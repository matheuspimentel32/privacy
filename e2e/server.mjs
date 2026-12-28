// Ambiente dos testes de tela: versão compilada, banco próprio e vazio, recriado a cada execução.
// Sem argumento: SSO já configurado, porta 3200. Com "root": sistema recém-instalado, porta 3201.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url)), file = join(root, '.env'), api = join(root, 'apps/api');
if (existsSync(file)) process.loadEnvFile(file);
const pg = createRequire(join(api, 'package.json'))('pg'), fresh = process.argv[2] === 'root', port = fresh ? '3201' : '3200', DB = fresh ? 'csd_privacy_e2e_root' : 'csd_privacy_e2e', at = (u) => { const x = new URL(u); x.pathname = `/${DB}`; return x.toString(); };
const owner = new pg.Client(process.env.MIGRATION_DATABASE_URL);
await owner.connect(); await owner.query(`DROP DATABASE IF EXISTS ${DB} WITH (FORCE)`); await owner.query(`CREATE DATABASE ${DB}`); await owner.end();
const env = { ...process.env, APP_ENV: 'DEV', PORT: port, APP_BASE_URL: `http://localhost:${port}`, DATABASE_URL: at(process.env.DATABASE_URL), MIGRATION_DATABASE_URL: at(process.env.MIGRATION_DATABASE_URL), WEB_DIST: join(root, 'apps/web/dist'), LOG_LEVEL: 'warn', BREAKGLASS_ENABLED: 'false' };
const tsx = join(root, 'node_modules/tsx/dist/cli.mjs'), run = (f, cwd = api) => execFileSync(process.execPath, [tsx, f], { cwd, env, stdio: 'inherit' });
const kids = [], up = async (url) => { for (let i = 0; i < 80; i++) { try { if ((await fetch(url)).ok) return true; } catch { /* ainda subindo */ } await new Promise((r) => setTimeout(r, 250)); } return false; };
const stop = () => { for (const k of kids) k.kill('SIGTERM'); process.exit(0); };
process.on('SIGTERM', stop); process.on('SIGINT', stop);
const idp = `${process.env.DEV_IDP_URL}/federationmetadata.xml`;
if (!(await fetch(idp).then((r) => r.ok, () => false))) { kids.push(spawn(process.execPath, [tsx, 'src/server.ts'], { cwd: join(root, 'tools/dev-idp'), env, stdio: 'inherit' })); if (!(await up(idp))) process.exit(1); }
run('src/cli/migrate.ts');
if (fresh) {
  const out = execFileSync(process.execPath, [tsx, 'src/cli/root-reset.ts'], { cwd: api, env }).toString();
  mkdirSync(join(root, '.dev'), { recursive: true }); writeFileSync(join(root, '.dev/e2e-root.txt'), /provisória: (\S+)/.exec(out)[1], { mode: 0o600 });
} else {
  run('dev/setup.ts');
  // Todos os testes saem do mesmo endereço, em paralelo, e passariam do limite por minuto. O limite é testado em apps/api/test/barriers.test.ts.
  const db = new pg.Client(at(process.env.MIGRATION_DATABASE_URL)); await db.connect(); await db.query(`INSERT INTO parameter (key, value, version, updated_at) VALUES ('security', '{"requestsPerMinute":6000}', 1, now())`); await db.end();
}
const app = spawn(process.execPath, ['dist/main.js'], { cwd: api, env, stdio: 'inherit' });
kids.push(app); app.on('exit', (c) => process.exit(c ?? 1));
