import { z } from 'zod';
import { readCredential } from '../mail/graph.js';

const minutes = (d: number) => z.coerce.number().int().positive().default(d);
const schema = z.object({
  APP_ENV: z.enum(['DEV', 'HML', 'PRD']),
  APP_BASE_URL: z.url().transform((u) => u.replace(/\/+$/, '')),
  /** Versão publicada, gravada em cada evento da trilha. */
  APP_VERSION: z.string().regex(/^[\w.+-]{0,60}$/).default('').transform((v) => v || 'local'),
  PORT: z.coerce.number().int().default(3000),
  TRUST_PROXY: z.string().default(''),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),
  DATABASE_URL: z.string().min(1),
  /** "id:base64" separados por vírgula. O primeiro cifra; os demais só decifram (rotação). */
  CONFIG_ENCRYPTION_KEY: z.string().min(1),
  SESSION_SECRET: z.string().min(32),
  SESSION_IDLE_TIMEOUT_MIN: minutes(30),
  SESSION_ABSOLUTE_TIMEOUT_MIN: minutes(480),
  SESSION_REVALIDATE_INTERVAL_MIN: minutes(30),
  REAUTH_WINDOW_MIN: minutes(5),
  /** Conta de emergência disponível também com o SSO ativo (ADR 0007). Só "false" desliga. */
  BREAKGLASS_ENABLED: z.enum(['true', 'false', '']).default('').transform((v) => v !== 'false'),
  S3_ENDPOINT: z.string().default(''),
  S3_REGION: z.string().min(1),
  S3_BUCKET: z.string().min(1),
  AUDIT_BUCKET: z.string().min(1),
  S3_ACCESS_KEY_ID: z.string().default(''),
  S3_SECRET_ACCESS_KEY: z.string().default(''),
  /** Avisos por e-mail (ADR 0022). "simulated": nada sai do sistema. O envio real só liga com "graph" e o certificado. */
  MAIL_MODE: z.enum(['simulated', 'graph', '']).default('').transform((v) => v || 'simulated'),
  /** PEM com o certificado e a chave privada, em base64. Fica no cofre de segredos, nunca no banco. */
  MAIL_CERTIFICATE: z.string().default(''),
  WEB_DIST: z.string().default(''),
  JOBS_ENABLED: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
});
export type Env = z.infer<typeof schema>;
export const ENV = Symbol('ENV');

const isLocal = (u: string): boolean => ['localhost', '127.0.0.1'].includes(new URL(u).hostname);

/** Partida segura: configuração incompleta ou insegura impede o sistema de subir. */
export function loadEnv(src: Record<string, string | undefined> = process.env): Env {
  const r = schema.safeParse(src);
  if (!r.success) throw new Error(`Configuração inválida: ${[...new Set(r.error.issues.map((i) => i.path.join('.')))].join(', ')}`);
  const e = r.data, bad: string[] = [];
  for (const k of ['AUTH_MODE', 'AUTH_BYPASS', 'DISABLE_AUTH', 'SKIP_AUTH']) if (src[k]) bad.push(`${k} não é aceito: não existe modo sem autenticação`);
  if (src.NODE_TLS_REJECT_UNAUTHORIZED === '0') bad.push('verificação de certificado desligada');
  try { parseKeys(e.CONFIG_ENCRYPTION_KEY); } catch { bad.push('CONFIG_ENCRYPTION_KEY deve ter o formato id:base64 com 32 bytes'); }
  if (e.MAIL_MODE === 'graph' && !e.MAIL_CERTIFICATE) bad.push('MAIL_MODE=graph exige MAIL_CERTIFICATE');
  if (e.MAIL_CERTIFICATE) try { readCredential(e.MAIL_CERTIFICATE); } catch { bad.push('MAIL_CERTIFICATE deve ter o certificado e a chave RSA correspondente, em PEM e base64'); }
  if (e.APP_ENV === 'DEV') {
    if (!isLocal(e.APP_BASE_URL)) bad.push('APP_ENV=DEV só funciona em localhost');
  } else {
    if (!e.APP_BASE_URL.startsWith('https://')) bad.push('APP_BASE_URL deve usar https');
    if (!/[?&]sslmode=verify-full(&|$)/.test(e.DATABASE_URL)) bad.push('DATABASE_URL deve usar sslmode=verify-full');
    if (e.S3_ENDPOINT && !e.S3_ENDPOINT.startsWith('https://')) bad.push('S3_ENDPOINT deve usar https');
  }
  if (bad.length) throw new Error(`Configuração insegura: ${bad.join('; ')}`);
  return e;
}
export function parseKeys(v: string): { id: string; key: Buffer }[] {
  const keys = v.split(',').map((x) => {
    const [id, b64] = x.trim().split(':');
    const key = Buffer.from(b64 ?? '', 'base64');
    if (!id || !/^[\w-]{1,20}$/.test(id) || key.length !== 32) throw new Error('chave inválida');
    return { id, key };
  });
  return keys;
}
