import { Inject, Injectable } from '@nestjs/common';
import { type auditQuery, fold } from '@csd/shared';
import type { z } from 'zod';
import { type AuditRow, GENESIS, payload } from '../core/audit.js';
import { sha256 } from '../core/crypto.js';
import { Db, type Prisma } from '../core/db.js';
import { errorInfo, logger } from '../core/logger.js';
import { Params } from '../core/params.js';
import { Storage } from '../exports/storage.js';

type Query = z.output<typeof auditQuery>;
const RANGE = { critical: { gte: 7 }, attention: { gte: 5, lte: 6 }, info: { lte: 4 } } as const;
/** Início do dia em São Paulo (UTC-3, sem horário de verão desde 2019). */
const start = (d: string): Date => new Date(`${d}T00:00:00.000-03:00`);
/** Como a tela mostra quem não é uma pessoa identificada. */
const ACTOR: Record<string, string> = { sistema: 'system', 'conta root': 'root', substituto: 'substitute', 'nao identificado': 'anonymous', unidentified: 'anonymous', deputy: 'substitute', 'root account': 'root' };
const json = (e: AuditRow) => ({ ...e, id: String(e.id) });

@Injectable()
export class AuditService {
  constructor(@Inject(Db) private readonly db: Db, @Inject(Params) private readonly params: Params, @Inject(Storage) private readonly storage: Storage) {}

  private async where(q: Query): Promise<Prisma.AuditEventWhereInput> {
    const and: Prisma.AuditEventWhereInput[] = [];
    if (q.from) and.push({ timestampUtc: { gte: start(q.from) } });
    if (q.to) and.push({ timestampUtc: { lt: new Date(start(q.to).getTime() + 86_400_000) } });
    if (q.module) and.push({ module: q.module });
    if (q.action) and.push({ action: q.action });
    if (q.result) and.push({ result: q.result });
    if (q.severity) and.push({ severity: RANGE[q.severity] });
    const has = (v: string) => ({ contains: v, mode: 'insensitive' as const });
    if (q.actor) {
      const ids = (await this.db.client.appUser.findMany({ where: { OR: [{ name: has(q.actor) }, { email: has(q.actor) }] }, select: { id: true }, take: 500 })).map((u) => u.id);
      if (/^#?\d{1,9}$/.test(q.actor)) ids.push(Number(q.actor.replace('#', '')));
      and.push({ OR: [{ actorUserId: { in: ids } }, { actorType: { equals: ACTOR[fold(q.actor)] ?? q.actor.toLowerCase() } }] });
    }
    if (q.q) and.push({ OR: [{ action: has(q.q) }, { entityType: has(q.q) }, { entityId: { equals: q.q } }, { reason: has(q.q) }, { ip: { equals: q.q } }, { correlationId: { equals: q.q } }] });
    return { AND: and };
  }
  private async withNames(rows: AuditRow[]) {
    const ids = [...new Set(rows.flatMap((r) => (r.actorUserId ? [r.actorUserId] : [])))];
    const names = new Map((await this.db.client.appUser.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    return rows.map((r) => ({ ...json(r), actorName: r.actorUserId ? (names.get(r.actorUserId) ?? `#${r.actorUserId}`) : null }));
  }
  async search(q: Query) {
    const where = await this.where(q), c = this.db.client.auditEvent;
    const [total, rows, actions] = await Promise.all([c.count({ where }), c.findMany({ where, orderBy: { id: 'desc' }, skip: (q.page - 1) * q.size, take: q.size }), c.groupBy({ by: ['module', 'action'] })]);
    const { page: _p, size: _s, ...filters } = q;
    await this.db.log({ module: 'audit', action: 'audit_viewed', after: { filters: Object.keys(filters).filter((k) => filters[k as keyof typeof filters]), page: q.page }, severity: 3 });
    const last = await c.findFirst({ where: { action: 'audit_chain_checked' }, orderBy: { id: 'desc' } });
    return { total, items: await this.withNames(rows), actions: actions.map((a) => a.action).sort(), modules: [...new Set(actions.map((a) => a.module))].sort(), chain: last ? { ok: last.result === 'success', at: last.timestampUtc } : null };
  }
  async rows(q: Query, max = 100_000): Promise<unknown[][]> {
    const where = await this.where(q), out: unknown[][] = [];
    for (let before: bigint | null = null; out.length < max;) {
      const batch: AuditRow[] = await this.db.client.auditEvent.findMany({ where: { AND: [where, before === null ? {} : { id: { lt: before } }] }, orderBy: { id: 'desc' }, take: 2000 });
      if (!batch.length) break;
      before = batch.at(-1)!.id;
      for (const e of await this.withNames(batch)) out.push([e.id, e.timestampUtc.toISOString(), e.actorUserId ?? '', e.actorName ?? '', e.actorType, e.actorRoles.join(', '), e.authMethod ?? '', e.sessionRef ?? '', e.ip ?? '', e.method ?? '', e.route ?? '', e.correlationId ?? '', e.module, e.action, e.entityType ?? '', e.entityId ?? '', e.before ? JSON.stringify(e.before) : '', e.after ? JSON.stringify(e.after) : '', e.result, e.reason ?? '', e.severity, e.httpStatus ?? '', e.userAgent ?? '', e.appVersion ?? '', e.host ?? '', e.hash]);
    }
    return out;
  }
  static readonly COLUMNS = ['id', 'timestamp_utc', 'actor_user_id', 'actor_name', 'actor_type', 'actor_roles', 'auth_method', 'session_ref', 'ip', 'method', 'route', 'correlation_id', 'module', 'action', 'entity_type', 'entity_id', 'before', 'after', 'result', 'reason', 'severity', 'http_status', 'user_agent', 'app_version', 'host', 'hash'];

  /** Refaz a cadeia inteira e aponta o primeiro evento divergente. */
  async verify(): Promise<{ ok: boolean; checked: number; brokenAt: string | null }> {
    let prev = GENESIS, last = -1n, checked = 0;
    for (;;) {
      const rows = await this.db.client.auditEvent.findMany({ where: { id: { gt: last } }, orderBy: { id: 'asc' }, take: 1000 });
      if (!rows.length) return { ok: true, checked, brokenAt: null };
      for (const { hash, prevHash, ...e } of rows) { if (prevHash !== prev || hash !== sha256(prev + payload(e))) return { ok: false, checked, brokenAt: String(e.id) }; prev = hash; last = e.id; checked++; }
    }
  }
  async checkChain() {
    const r = await this.verify();
    await this.db.log({ module: 'audit', action: 'audit_chain_checked', result: r.ok ? 'success' : 'error', after: { checked: r.checked, brokenAt: r.brokenAt }, severity: r.ok ? 3 : 10 });
    return r;
  }
  /** Eventos de ontem, em cópia com Object Lock. */
  async archive(day: string): Promise<number> {
    const { retentionYears } = await this.params.get('audit'), from = start(day), until = new Date();
    until.setUTCFullYear(until.getUTCFullYear() + retentionYears);
    const rows = await this.db.client.auditEvent.findMany({ where: { timestampUtc: { gte: from, lt: new Date(from.getTime() + 86_400_000) } }, orderBy: { id: 'asc' } });
    if (!rows.length) return 0;
    try {
      await this.storage.putLocked(`audit/${day.replaceAll('-', '/')}.ndjson`, Buffer.from(rows.map((r) => JSON.stringify(json(r))).join('\n') + '\n'), until);
      await this.db.log({ module: 'audit', action: 'audit_archived', after: { day, events: rows.length }, severity: 3 });
    } catch (e) {
      logger.error({ err: errorInfo(e) }, 'falha ao arquivar a trilha');
      await this.db.log({ module: 'audit', action: 'audit_archived', result: 'error', after: { day }, severity: 8 });
      throw e;
    }
    return rows.length;
  }
}
