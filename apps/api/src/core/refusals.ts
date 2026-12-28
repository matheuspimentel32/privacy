import { Inject, Injectable } from '@nestjs/common';
import type { AuditInput } from './audit.js';
import { ctx, type RequestContext, requestContext } from './context.js';
import { Db } from './db.js';
import type { FieldIssue } from './errors.js';
import { errorInfo, logger } from './logger.js';

/** Recusas que já têm evento próprio ou fazem parte do uso normal. */
const SILENT = new Set(['REVALIDATE_REQUIRED', 'SESSION_EXPIRED']);
const FILE = /^(CSV_|BACKUP_|LOGO_|IMPORT_CHANGED$)/, LIMIT = new Set(['RATE_LIMITED', 'EXPORT_LIMIT']), INPUT = new Set(['VALIDATION', 'TOO_LARGE', 'MALFORMED']);
/** Tentativas de contornar uma regra de segurança. */
const SENSITIVE = new Set(['OWN_ROLE', 'OWN_GROUP', 'OWN_USER', 'LAST_ADMIN', 'ADMIN_CANNOT_DECIDE', 'ADMIN_CANNOT_BE_SCOPED', 'ADMIN_ROLE_FIXED', 'ROOT_SETUP_REQUIRED', 'SSO_ISSUER', 'METADATA_URL', 'CERTIFICATE_INVALID']);
const MODULE: Record<string, AuditInput['module']> = { auth: 'auth', inventory: 'inventory', lookup: 'lookup', dpias: 'dpia', requests: 'requests', admin: 'admin', audit: 'audit' };
/** Nome do campo recusado, nunca o valor. Chave inventada por quem envia não é repetida. */
const field = (f: string): string => (f.length <= 120 && f.split('.').every((p) => /^(?:[A-Za-z][\w-]{0,40}|\d{1,6})$/.test(p)) ? f : 'outro');

/** Evento da trilha para uma recusa: entrada inválida, registro sem acesso, excesso, arquivo ou regra. */
export function refusal(code: string, status: number, details: unknown, known: boolean): AuditInput | null {
  const c = ctx(), module = MODULE[c?.route.split('/')[2] ?? ''] ?? 'system', base = { module, result: 'denied' as const, reason: code, httpStatus: status };
  if (SILENT.has(code)) return null;
  if (code === 'UNAUTHENTICATED') return c?.route === '/api/auth/me' ? null : { ...base, module: 'auth', action: 'session_invalid', severity: 4 };
  if (code === 'NOT_FOUND') return known ? { ...base, action: 'record_unavailable', severity: 5 } : { ...base, action: 'route_unknown', severity: 4 };
  if (LIMIT.has(code)) return { ...base, action: 'limit_exceeded', severity: 6 };
  if (INPUT.has(code)) {
    const fields = Array.isArray(details) ? [...new Set((details as FieldIssue[]).map((d) => field(d.field)))].slice(0, 30) : [];
    // Campo que não existe no formulário e corpo fora do formato não saem da tela: vieram de fora dela.
    return { ...base, action: 'input_refused', severity: fields.some((f) => /(^|\.)extra$/.test(f)) || code !== 'VALIDATION' ? 5 : 3, ...(fields.length ? { after: { fields } } : {}) };
  }
  if (FILE.test(code)) return { ...base, action: 'file_refused', severity: code === 'BACKUP_SIGNATURE' ? 8 : 5 };
  if (code === 'METADATA_FETCH') return { ...base, action: 'external_failure', result: 'error', severity: 5 };
  return { ...base, action: 'action_refused', severity: SENSITIVE.has(code) ? 7 : 4 };
}

const PER_MINUTE = 20;
interface Bucket { n: number; reset: number; last: { event: AuditInput; ctx: RequestContext } | null }
/**
 * Impede que alguém encha a trilha repetindo a mesma recusa: por origem e por tipo, as primeiras do minuto
 * são gravadas uma a uma e as demais viram um evento só, com a quantidade.
 */
@Injectable()
export class Refusals {
  private readonly m = new Map<string, Bucket>();
  constructor(@Inject(Db) private readonly db: Db) {}
  async record(event: AuditInput): Promise<void> {
    const c = ctx(); if (!c || c.recorded) return;
    const key = `${event.action}:${c.session?.id ?? c.ip}`, now = Date.now();
    let b = this.m.get(key);
    if (b && b.reset < now) { await this.close(key, b); b = undefined; }
    if (!b) { if (this.m.size > 20_000) await this.flush(true); b = { n: 0, reset: now + 60_000, last: null }; this.m.set(key, b); }
    if (++b.n > PER_MINUTE) { b.last = { event, ctx: { ...c } }; return; }
    await this.db.log(event);
  }
  private async close(key: string, b: Bucket): Promise<void> {
    this.m.delete(key);
    if (b.last) { const { event, ctx: c } = b.last, grouped = b.n - PER_MINUTE; await requestContext.run(c, () => this.db.log({ ...event, after: { ...event.after, grouped } })); }
  }
  /** Grava os agrupados cujo minuto terminou. Na parada, todos. */
  async flush(all = false): Promise<void> {
    for (const [k, b] of [...this.m]) if (all || b.reset < Date.now()) await this.close(k, b).catch((e: unknown) => logger.error({ err: errorInfo(e) }, 'falha ao registrar recusas agrupadas'));
  }
}
