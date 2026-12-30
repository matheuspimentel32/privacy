import type { ModuleKey } from '@csd/shared';
import { ctx } from './context.js';
import { canonical, sha256 } from './crypto.js';
import { LOCKS, lock, Prisma, type Tx } from './db.js';

export interface AuditInput {
  module: ModuleKey | 'auth' | 'system'; action: string; entityType?: string; entityId?: string | number;
  before?: Record<string, unknown> | null; after?: Record<string, unknown> | null;
  result?: 'success' | 'denied' | 'error'; reason?: string; severity?: number;
  /** Para eventos em que a sessão ainda não está no contexto (entrada e saída). */
  actorUserId?: number | null; actorType?: 'user' | 'root' | 'substitute' | 'system' | 'anonymous'; authMethod?: string; sessionRef?: string; actorRoles?: string[];
  /** Código da resposta, nos eventos de recusa e de erro. */
  httpStatus?: number;
}
/** De onde o evento saiu. Preenchido na partida. */
export const origin: { version: string | null; host: string | null } = { version: null, host: null };
const clean = (s: string | undefined, max: number): string | null =>
  s ? s.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').slice(0, max) : null;

export type AuditRow = Awaited<ReturnType<Tx['auditEvent']['findMany']>>[number];
/** Endereço pedido, sem o que possa ser dado pessoal digitado por engano: sequência longa de números, CPF ou e-mail. */
export const cleanRoute = (r: string | undefined): string | null => clean(r?.replace(/%40/gi, '@').replace(/[^/@]+@[^/@]+/g, '[removido]').replace(/\d{3}\.\d{3}\.\d{3}-\d{2}|(?<![\w-])\d{10,}(?![\w-])/g, '[removido]').replace(/[^\w\-./%~:[\]]/g, '_'), 200);
/** Conteúdo coberto pelo hash. Alterar esta função invalida a conferência da cadeia já gravada. */
export function payload(e: Omit<AuditRow, 'hash' | 'prevHash'>): string {
  return canonical({
    id: String(e.id), timestamp_utc: e.timestampUtc.toISOString(), actor_user_id: e.actorUserId, actor_type: e.actorType, actor_roles: e.actorRoles,
    auth_method: e.authMethod, session_ref: e.sessionRef, ip: e.ip, user_agent: e.userAgent, method: e.method, route: e.route,
    correlation_id: e.correlationId, module: e.module, action: e.action, entity_type: e.entityType, entity_id: e.entityId,
    before: e.before, after: e.after, result: e.result, reason: e.reason, severity: e.severity,
    // Atributos posteriores: entram só quando existem, para o hash dos eventos antigos continuar válido.
    ...(e.httpStatus !== null ? { http_status: e.httpStatus } : {}), ...(e.appVersion !== null ? { app_version: e.appVersion } : {}), ...(e.host !== null ? { host: e.host } : {}),
  });
}
export const GENESIS = '0'.repeat(64);

export async function appendEvents(tx: Tx, events: AuditInput[]): Promise<void> {
  if (!events.length) return;
  await lock(tx, LOCKS.audit);
  let prev = (await tx.auditEvent.findFirst({ orderBy: { id: 'desc' }, select: { hash: true } }))?.hash ?? GENESIS;
  const c = ctx(), s = c?.session;
  for (const e of events) {
    const [{ id } = { id: 0n }] = await tx.$queryRaw<{ id: bigint }[]>`SELECT nextval('audit_event_id_seq') AS id`;
    const row = {
      id, timestampUtc: new Date(),
      actorUserId: e.actorUserId !== undefined ? e.actorUserId : (s?.userId ?? null),
      actorType: e.actorType ?? (s ? (s.kind === 'root' ? 'root' : 'user') : e.actorUserId ? 'user' : c ? 'anonymous' : 'system'),
      actorRoles: e.actorRoles ?? c?.access?.roleNames ?? [], authMethod: e.authMethod ?? (s ? (s.kind === 'root' ? 'break_glass' : 'saml') : null),
      sessionRef: e.sessionRef ?? s?.id ?? null, ip: clean(c?.ip, 64), userAgent: clean(c?.userAgent, 200), method: c?.method ?? null,
      route: cleanRoute(c?.route), correlationId: c?.requestId ?? null, module: e.module, action: e.action,
      entityType: e.entityType ?? null, entityId: e.entityId === undefined ? null : String(e.entityId),
      before: (e.before ?? null) as Prisma.JsonValue, after: (e.after ?? null) as Prisma.JsonValue,
      result: e.result ?? 'success', reason: clean(e.reason, 200), severity: e.severity ?? 3, httpStatus: e.httpStatus ?? null, appVersion: origin.version, host: origin.host,
    };
    const hash = sha256(prev + payload(row));
    await tx.auditEvent.create({ data: { ...row, before: e.before ? (e.before as Prisma.InputJsonValue) : Prisma.DbNull, after: e.after ? (e.after as Prisma.InputJsonValue) : Prisma.DbNull, prevHash: prev, hash } });
    await tx.siemOutbox.create({ data: { eventId: id } });
    prev = hash;
  }
}

/** Texto livre: a trilha registra que mudou, sem o conteúdo (seção 8). */
const FREE_TEXT = new Set(['description', 'justification', 'opinion', 'note', 'text', 'holderName', 'holderEmail', 'evidenceRef', 'contractRef', 'explanation', 'replyTemplate', 'descriptionSensitive', 'help',
  'name:person', 'substituteName', 'substituteEmail', 'email']);
export function diff(before: Record<string, unknown> | null, after: Record<string, unknown> | null, personal: string[] = []): Pick<AuditInput, 'before' | 'after'> {
  const b: Record<string, unknown> = {}, a: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])) {
    const x = before?.[k] ?? null, y = after?.[k] ?? null;
    if (canonical(x) === canonical(y)) continue;
    const hide = FREE_TEXT.has(k) || personal.includes(k);
    const show = (v: unknown) => (hide && v !== null && v !== '' ? '[texto não registrado]' : v instanceof Date ? v.toISOString() : v);
    if (before) b[k] = show(x);
    if (after) a[k] = show(y);
  }
  return { before: before ? b : null, after: after ? a : null };
}
