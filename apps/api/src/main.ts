import { loadEnv } from './core/env.js';
import { errorInfo, logger } from './core/logger.js';

try {
  const env = loadEnv();
  const { start } = await import('./app.js');
  await start(env);
} catch (e) {
  // A mensagem da configuração não traz valores, só os nomes das variáveis.
  logger.error({ err: errorInfo(e) }, e instanceof Error && e.message.startsWith('Configuração') ? e.message : 'o sistema não iniciou');
  process.exit(1);
}
