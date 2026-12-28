import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ENV, parseKeys, type Env } from './env.js';

export const sha256 = (v: string | Uint8Array): string => createHash('sha256').update(v).digest('hex');
export const randomToken = (bytes = 32): string => randomBytes(bytes).toString('base64url');
export function safeEqual(a: string, b: string): boolean {
  const x = createHash('sha256').update(a).digest(), y = createHash('sha256').update(b).digest();
  return timingSafeEqual(x, y);
}
/** JSON com chaves ordenadas: o mesmo conteúdo gera sempre o mesmo texto. */
export function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (v instanceof Date) return JSON.stringify(v.toISOString());
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  return `{${Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`).join(',')}}`;
}

/** Valor cifrado que não abre: chave errada ou conteúdo alterado. O nome vai para a trilha. */
export class DecryptError extends Error { override readonly name = 'DecryptError'; }

@Injectable()
export class CryptoService {
  private readonly keys: { id: string; key: Buffer }[];
  constructor(@Inject(ENV) private readonly env: Env) { this.keys = parseKeys(env.CONFIG_ENCRYPTION_KEY); }

  private derive(k: Buffer, use: string): Buffer { return Buffer.from(hkdfSync('sha256', k, 'csd-privacy', use, 32)); }

  /** AES-256-GCM, com o identificador da chave no resultado para permitir rotação. */
  encrypt(plain: string, use: string): string {
    const k = this.keys[0]!, iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.derive(k.key, use), iv);
    c.setAAD(Buffer.from(use));
    const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return [k.id, iv.toString('base64'), c.getAuthTag().toString('base64'), data.toString('base64')].join('.');
  }
  decrypt(value: string, use: string): string {
    const [id, iv, tag, data] = value.split('.');
    const k = this.keys.find((x) => x.id === id);
    if (!k || !iv || !tag || data === undefined) throw new DecryptError('valor cifrado inválido');
    const d = createDecipheriv('aes-256-gcm', this.derive(k.key, use), Buffer.from(iv, 'base64'), { authTagLength: 16 });
    d.setAAD(Buffer.from(use));
    try { d.setAuthTag(Buffer.from(tag, 'base64')); return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8'); } catch { throw new DecryptError('valor cifrado inválido'); }
  }
  /** Identificador da chave em uso. Não é segredo. */
  get keyId(): string { return this.keys[0]!.id; }
  sign(content: string): { keyId: string; hmac: string } {
    const k = this.keys[0]!;
    return { keyId: k.id, hmac: createHmac('sha256', this.derive(k.key, 'backup-hmac')).update(content).digest('hex') };
  }
  verify(content: string, keyId: string, hmac: string): boolean {
    const k = this.keys.find((x) => x.id === keyId);
    return !!k && safeEqual(createHmac('sha256', this.derive(k.key, 'backup-hmac')).update(content).digest('hex'), hmac);
  }
  /** Só o hash do identificador da sessão vai para o banco e para a trilha. */
  tokenHash(token: string): string { return createHmac('sha256', this.env.SESSION_SECRET).update(token).digest('hex'); }
}
