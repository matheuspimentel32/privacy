/** Cria a conta root ou redefine a senha. Mostra a senha uma única vez, no terminal do servidor. */
import { resetRoot } from '../auth/root.service.js';
import { Db } from '../core/db.js';
import { loadEnv } from '../core/env.js';

const db = new Db(loadEnv());
const password = await db.tx(async (tx, log) => {
  const p = await resetRoot(tx);
  log({ module: 'auth', action: 'root_reset', actorType: 'system', severity: 10 });
  return p;
});
await db.client.$disconnect();
process.stdout.write(`\nConta root redefinida.\nUsuário: root\nSenha provisória: ${password}\n\nAnote agora: ela não será exibida de novo. A troca é obrigatória no primeiro acesso.\n`);
