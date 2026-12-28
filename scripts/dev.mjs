// Sobe o ambiente local completo: banco, arquivos, IdP de desenvolvimento, servidor e tela.
import { spawn, spawnSync } from 'node:child_process';
import { createConnection } from 'node:net';
const sh = (cmd) => { console.log(`> ${cmd}`); const r = spawnSync(cmd, { shell: true, stdio: 'inherit' }); if (r.status) process.exit(r.status ?? 1); };
const open = (port) => new Promise((done) => { const s = createConnection({ port, host: '127.0.0.1' }); s.on('connect', () => { s.destroy(); done(true); }); s.on('error', () => done(false)); });
const until = async (port, name) => { for (let i = 0; i < 60; i++) { if (await open(port)) return; await new Promise((r) => setTimeout(r, 500)); } console.error(`${name} não respondeu na porta ${port}.`); process.exit(1); };
const children = [];
const run = (cmd) => { const p = spawn(cmd, { shell: true, stdio: 'inherit', detached: true }); children.push(p); p.on('exit', (c) => stop(c ?? 0)); };
let ending = false;
function stop(code = 0) { if (ending) return; ending = true; for (const p of children) try { process.kill(-p.pid, 'SIGTERM'); } catch { /* já terminou */ } process.exit(code); }
process.on('SIGINT', () => stop()); process.on('SIGTERM', () => stop());

sh('node scripts/setup.mjs');
sh('docker compose up -d --wait');
sh('npm run build -w @csd/shared --silent');
sh('npm run generate -w @csd/api --silent');
sh('npm run migrate -w @csd/api --silent');
if (!(await open(4100))) run('npm run start -w @csd/dev-idp --silent');
await until(4100, 'O IdP de desenvolvimento');
sh('npm run dev:setup -w @csd/api --silent');
if (await open(3100)) { console.error('A porta 3100 já está em uso. Encerre o outro processo e tente de novo.'); stop(1); }
run('npm run dev -w @csd/api --silent');
await until(3100, 'O servidor');
run('npm run dev -w @csd/web --silent');
await until(5173, 'A tela').catch(() => undefined);
console.log('\nPronto: http://localhost:5173\nPara encerrar, use Ctrl+C.');
