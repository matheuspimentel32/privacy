/** Migrations, fila de tarefas e permissões. Roda com o dono do banco, fora da aplicação. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { PgBoss } from 'pg-boss';
import { pgOptions } from '../core/db.js';
import { QUEUES } from '../jobs/queues.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
/**
 * O motor do Prisma não entende sslmode=verify-full e aceitaria qualquer certificado. Aqui o pedido vira a opção dele que confere certificado e nome do servidor.
 * A autoridade vai em SSL_CERT_FILE porque sslcert só lê o primeiro certificado do arquivo.
 */
export function prismaEnv(ownerUrl: string): Record<string, string> {
  const u = new URL(ownerUrl), ca = u.searchParams.get('sslrootcert') ?? process.env.PGSSLROOTCERT;
  if (u.searchParams.get('sslmode') !== 'verify-full') return { MIGRATION_DATABASE_URL: ownerUrl };
  u.searchParams.delete('sslrootcert'); u.searchParams.set('sslmode', 'require'); u.searchParams.set('sslaccept', 'strict');
  return { MIGRATION_DATABASE_URL: u.toString(), ...(ca ? { SSL_CERT_FILE: ca } : {}) };
}
/** Banco em outro servidor só com a identidade dele conferida: a senha do dono e a estrutura passam por essa conexão. */
export function requireVerified(ownerUrl: string): void {
  const u = new URL(ownerUrl); if (!['localhost', '127.0.0.1'].includes(u.hostname) && u.searchParams.get('sslmode') !== 'verify-full') throw new Error('MIGRATION_DATABASE_URL deve usar sslmode=verify-full');
}
export async function migrate(ownerUrl: string, appRole: string): Promise<void> {
  if (!/^[a-z_][a-z0-9_]{0,40}$/.test(appRole)) throw new Error('APP_DB_USER inválido');
  const prisma = createRequire(join(root, 'package.json')).resolve('prisma/build/index.js');
  execFileSync(process.execPath, [prisma, 'migrate', 'deploy'], { cwd: root, env: { ...process.env, ...prismaEnv(ownerUrl), CHECKPOINT_DISABLE: '1' }, stdio: ['ignore', 'pipe', 'inherit'] });
  const boss = new PgBoss({ ...pgOptions(ownerUrl), schema: 'pgboss', supervise: false, schedule: false });
  await boss.start();
  for (const q of QUEUES) if (!(await boss.getQueue(q))) await boss.createQueue(q, { retryLimit: q === 'export' ? 0 : 2, expireInSeconds: 600 });
  await boss.stop({ graceful: false });
  const c = new pg.Client(pgOptions(ownerUrl));
  await c.connect();
  try {
    const role = `"${appRole}"`;
    await c.query(readFileSync(join(root, 'prisma', 'grants.sql'), 'utf8').replaceAll(':"app"', role));
    await c.query(`GRANT USAGE ON SCHEMA pgboss TO ${role}; GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO ${role}; GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA pgboss TO ${role}; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pgboss TO ${role};`);
  } finally { await c.end(); }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const url = process.env.MIGRATION_DATABASE_URL, role = process.env.APP_DB_USER;
  if (!url || !role) throw new Error('Informe MIGRATION_DATABASE_URL e APP_DB_USER');
  requireVerified(url); await migrate(url, role);
  process.stdout.write('Banco atualizado.\n');
}
