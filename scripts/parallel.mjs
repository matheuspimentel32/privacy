// Roda comandos independentes ao mesmo tempo. Falha se qualquer um falhar.
import { spawn } from 'node:child_process';
const run = (cmd) => new Promise((done) => {
  const start = Date.now(), p = spawn(cmd, { shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  p.on('close', (code) => { process.stdout.write(`\n=== ${cmd} (${((Date.now() - start) / 1000).toFixed(1)} s, código ${code})\n${out}`); done(code ?? 1); });
});
const codes = await Promise.all(process.argv.slice(2).map(run));
process.exit(codes.some(Boolean) ? 1 : 0);
