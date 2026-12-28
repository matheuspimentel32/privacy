import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { createKeyPair, type KeyPair } from '@csd/dev-idp';
import type { TestProject } from 'vitest/node';
import { migrate } from '../src/cli/migrate.js';

declare module 'vitest' { interface ProvidedContext { owner: string; app: string; template: string; keys: KeyPair; otherKeys: KeyPair } }
/** Cria um banco modelo já migrado. Cada arquivo de teste recebe uma cópia dele. */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const env = fileURLToPath(new URL('../../../.env', import.meta.url));
  if (!process.env.MIGRATION_DATABASE_URL && existsSync(env)) process.loadEnvFile(env);
  const owner = process.env.MIGRATION_DATABASE_URL, app = process.env.DATABASE_URL;
  if (!owner || !app) throw new Error('Os testes precisam do PostgreSQL. Rode "npm run setup" e "docker compose up -d".');
  const run = `csd_test_${randomBytes(4).toString('hex')}`, template = `${run}_t`, admin = new pg.Client(owner);
  await admin.connect();
  await admin.query(`CREATE DATABASE ${template}`);
  const at = (url: string, db: string) => { const u = new URL(url); u.pathname = `/${db}`; return u.toString(); };
  await migrate(at(owner, template), new URL(app).username);
  project.provide('owner', owner); project.provide('app', app); project.provide('template', template);
  project.provide('keys', createKeyPair()); project.provide('otherKeys', createKeyPair());
  return async () => {
    const { rows } = await admin.query<{ datname: string }>('SELECT datname FROM pg_database WHERE datname LIKE $1', [`${run}%`]);
    for (const r of rows) await admin.query(`DROP DATABASE IF EXISTS ${r.datname} WITH (FORCE)`);
    await admin.end();
  };
}
