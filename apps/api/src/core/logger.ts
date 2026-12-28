import { pino, type Logger } from 'pino';
import { ctx } from './context.js';
/** Log técnico em JSON. Sem corpo, cabeçalho, nome, e-mail ou segredo. A trilha de auditoria é outro canal. */
export const logger: Logger = pino({
  level: process.env.LOG_LEVEL ?? 'info', base: { app: 'csd-privacy' }, timestamp: pino.stdTimeFunctions.isoTime,
  redact: { paths: ['*.password', '*.token', '*.secret', '*.cookie', '*.authorization', '*.SAMLResponse', '*.email', '*.name'], censor: '[removido]' },
  mixin: () => { const c = ctx(); return c ? { request_id: c.requestId, user_id: c.session?.userId ?? undefined, ip: c.ip } : {}; },
});
/** Mensagem de erro sem quebra de linha e sem valores vindos do banco ou da pessoa. */
export function errorInfo(e: unknown): { type: string; code?: string; at?: string } {
  const x = e as { name?: string; code?: string; stack?: string };
  const at = x?.stack?.split('\n').find((l) => l.includes('/src/') || l.includes('/dist/'))?.trim().slice(0, 200);
  return { type: String(x?.name ?? 'Error').slice(0, 60), ...(x?.code ? { code: String(x.code).slice(0, 30) } : {}), ...(at ? { at } : {}) };
}
