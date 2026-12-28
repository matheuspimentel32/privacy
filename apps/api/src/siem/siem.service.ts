import { X509Certificate } from 'node:crypto';
import { hostname } from 'node:os';
import { Inject, Injectable } from '@nestjs/common';
import { SIEM_TARGETS, type SiemFailure, type SiemFormat, type SiemInput, type SiemTarget } from '@csd/shared';
import { type AuditRow, diff } from '../core/audit.js';
import { actor } from '../core/context.js';
import { CryptoService, sha256 } from '../core/crypto.js';
import { Db, LOCKS, lock } from '../core/db.js';
import { ENV, type Env } from '../core/env.js';
import { conflict, invalid, refuse } from '../core/errors.js';
import { frame, jsonLines, splunkBody, syslogLine } from './format.js';
import { sendHttps, sendSyslog, SiemError } from './send.js';

const BATCH = 200, LEASE = 60_000, USE = 'siem-secret';
/** Enquanto o envio está desligado, a fila guarda só este período. A trilha continua completa no banco. */
const KEEP_OFF_DAYS = 30, KEEP_SENT_DAYS = 1;
interface Destination { target: SiemTarget; host: string; port: number; url: string; format: SiemFormat; framing: string; headerName: string; ca: string; keys: string[] }
type Saved = NonNullable<Awaited<ReturnType<Db['client']['siemConfig']['findUnique']>>>;

/** Envia a trilha ao SIEM a partir da fila, na ordem dos eventos. Uma falha não perde evento nem interrompe o sistema. */
@Injectable()
export class SiemService {
  private readonly dev: boolean;
  private readonly source: string;
  constructor(@Inject(Db) private readonly db: Db, @Inject(CryptoService) private readonly crypto: CryptoService, @Inject(ENV) env: Env) { this.dev = env.APP_ENV === 'DEV'; this.source = new URL(env.APP_BASE_URL).hostname; }

  /** Configuração e situação. As chaves guardadas nunca são devolvidas. */
  async view() {
    const c = await this.db.client.siemConfig.findUnique({ where: { id: 1 } }), wait = { deliveredAt: null };
    const [pending, first] = await Promise.all([this.db.client.siemOutbox.count({ where: wait }), this.db.client.siemOutbox.findFirst({ where: wait, orderBy: { eventId: 'asc' } })]);
    const oldest = first && c?.enabled ? ((await this.db.client.auditEvent.findUnique({ where: { id: first.eventId }, select: { timestampUtc: true } }))?.timestampUtc ?? null) : null;
    return {
      version: c?.version ?? 0,
      config: c ? { target: c.target as SiemTarget, enabled: c.enabled, host: c.host, port: c.port, url: c.url, format: c.format as SiemFormat, framing: c.framing as 'LF' | 'OCTET', headerName: c.headerName, ca: c.ca } : null,
      source: this.source,
      savedKeys: c ? this.keys(c).length : 0,
      status: { pending: c?.enabled ? pending : 0, oldest, failing: c?.failing ?? false, lastDeliveryAt: c?.lastDeliveryAt ?? null, lastErrorAt: c?.lastErrorAt ?? null, lastError: (c?.lastError ?? null) as SiemFailure | null },
    };
  }
  private keys(c: Pick<Saved, 'secrets'>): string[] { return c.secrets ? (JSON.parse(this.crypto.decrypt(c.secrets, USE)) as string[]) : []; }
  private destination(c: Saved): Destination { return { target: c.target as SiemTarget, host: c.host, port: c.port, url: c.url, format: c.format as SiemFormat, framing: c.framing, headerName: c.headerName, ca: c.ca, keys: this.keys(c) }; }

  async save(d: SiemInput): Promise<void> {
    const kind = SIEM_TARGETS[d.target], syslog = kind.transport === 'syslog', cur = await this.db.client.siemConfig.findUnique({ where: { id: 1 } });
    if ((cur?.version ?? 0) !== d.version) throw conflict();
    if (d.ca) try { new X509Certificate(d.ca); } catch { throw invalid([{ field: 'ca', code: 'INVALID' }]); }
    const next = { target: d.target, enabled: d.enabled, host: syslog ? d.host.toLowerCase() : '', port: syslog ? d.port : 0, url: syslog ? '' : d.url, format: kind.format ?? d.format, framing: d.framing, headerName: d.target === 'HTTPS' ? d.headerName : '', ca: d.ca };
    // A chave guardada não segue para outro destino: quem muda o endereço precisa informá-la de novo.
    const same = !!cur && cur.target === next.target && cur.url === next.url && cur.headerName === next.headerName, old = same ? this.keys(cur) : [];
    const keys = [d.secret, d.secret2].slice(0, kind.secrets).map((s, i) => s || (old[i] ?? '')), missing = keys.flatMap((k, i) => (k ? [] : [{ field: i ? 'secret2' : 'secret', code: 'REQUIRED' }]));
    if (missing.length) throw invalid(missing);
    // Só liga depois de uma entrega de teste aceita.
    if (d.enabled) await this.attempt({ ...next, keys });
    await this.db.tx(async (tx, log) => {
      await lock(tx, LOCKS.siem);
      const now = await tx.siemConfig.findUnique({ where: { id: 1 }, select: { version: true } });
      if ((now?.version ?? 0) !== d.version) throw conflict();
      const data = { ...next, secrets: keys.length ? this.crypto.encrypt(JSON.stringify(keys), USE) : null, updatedBy: actor().userId, updatedAt: new Date(), ...(d.enabled ? { failing: false, lastError: null, lastErrorAt: null } : {}) };
      await tx.siemConfig.upsert({ where: { id: 1 }, create: { id: 1, ...data, version: 1 }, update: { ...data, version: { increment: 1 } } });
      if (d.enabled) await tx.siemOutbox.updateMany({ where: { deliveredAt: null, attempts: { gt: 0 } }, data: { nextTryAt: new Date() } });
      const show = (x: typeof next) => ({ target: x.target, enabled: x.enabled, host: x.host, port: x.port, url: x.url, format: x.format, framing: x.framing, headerName: x.headerName, ca: x.ca ? sha256(x.ca).slice(0, 16) : '' });
      const change = diff(cur ? show(cur as unknown as typeof next) : null, show(next));
      log({ module: 'admin', action: 'siem_changed', entityType: 'siem_config', entityId: 1, before: change.before ?? null, after: { ...change.after, keyChanged: !!(d.secret || d.secret2) }, severity: 8 });
    });
  }
  /** Envia um evento de teste ao destino salvo. */
  async test(): Promise<void> {
    const c = await this.db.client.siemConfig.findUnique({ where: { id: 1 } });
    if (!c) throw refuse('SIEM_NOT_SET');
    await this.attempt(this.destination(c));
    await this.db.log({ module: 'admin', action: 'siem_tested', entityType: 'siem_config', entityId: 1, severity: 5 });
  }
  private async attempt(d: Destination): Promise<void> {
    const now = new Date(), event: AuditRow = { id: 0n, timestampUtc: now, actorUserId: null, actorType: 'system', actorRoles: [], authMethod: null, sessionRef: null, ip: null, userAgent: null, method: null, route: null, correlationId: null, module: 'system', action: 'siem_tested', entityType: null, entityId: null, before: null, after: null, result: 'success', reason: 'connection_test', severity: 1, httpStatus: null, appVersion: null, host: hostname(), prevHash: '', hash: '' };
    try { await this.deliver(d, [event]); } catch (e) {
      const code = e instanceof SiemError ? e.code : 'CONNECT';
      await this.db.log({ module: 'admin', action: 'siem_tested', entityType: 'siem_config', entityId: 1, result: 'error', reason: code, severity: 6 });
      throw refuse(`SIEM_${code}`);
    }
  }
  private async deliver(d: Destination, events: AuditRow[]): Promise<void> {
    if (SIEM_TARGETS[d.target].transport === 'syslog') { await sendSyslog({ host: d.host, port: d.port, ca: d.ca, dev: this.dev }, frame(events.map((e) => syslogLine(e, d.format, this.source)), d.framing)); return; }
    const [key = '', key2 = ''] = d.keys, u = new URL(d.url);
    if (d.target === 'SPLUNK') { if (u.pathname === '/') u.pathname = '/services/collector/event'; await sendHttps({ url: u.toString(), headers: { Authorization: `Splunk ${key}` }, ca: d.ca, dev: this.dev }, splunkBody(events, this.source)); return; }
    await sendHttps({ url: d.url, headers: d.target === 'GOOGLE' ? { 'X-goog-api-key': key, 'X-Webhook-Access-Key': key2 } : { [d.headerName]: key }, ca: d.ca, dev: this.dev }, jsonLines(events));
  }

  /** Uma instância envia por vez: a reserva vence sozinha se o processo cair no meio. */
  private async reserve(mine: Date | null): Promise<{ config: Saved; until: Date } | null> {
    const now = new Date(), until = new Date(now.getTime() + LEASE);
    const { count } = await this.db.client.siemConfig.updateMany({ where: { id: 1, enabled: true, OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }, ...(mine ? [{ leaseUntil: mine }] : [])] }, data: { leaseUntil: until } });
    const config = count ? await this.db.client.siemConfig.findUnique({ where: { id: 1 } }) : null;
    return config ? { config, until } : null;
  }
  /** Esvazia a fila em lotes. Devolve quantos eventos foram entregues. */
  async flush(maxBatches = 25): Promise<number> {
    const c = this.db.client; let mine: Date | null = null, sent = 0;
    try {
      for (let i = 0; i < maxBatches; i++) {
        const r = await this.reserve(mine); if (!r) break;
        mine = r.until;
        const rows = await c.siemOutbox.findMany({ where: { deliveredAt: null }, orderBy: { eventId: 'asc' }, take: BATCH });
        // O primeiro da fila decide: depois de uma falha, os demais esperam por ele.
        if (!rows[0] || rows[0].nextTryAt > new Date()) break;
        const ids = rows.map((x) => x.eventId), events = await c.auditEvent.findMany({ where: { id: { in: ids } }, orderBy: { id: 'asc' } });
        try { await this.deliver(this.destination(r.config), events); } catch (e) { await this.failed(ids, rows[0].attempts, e instanceof SiemError ? e.code : 'CONNECT', r.config.failing); break; }
        await this.db.tx(async (tx, log) => {
          await tx.siemOutbox.updateMany({ where: { eventId: { in: ids } }, data: { deliveredAt: new Date() } });
          await tx.siemConfig.update({ where: { id: 1 }, data: { lastDeliveryAt: new Date(), failing: false } });
          if (r.config.failing) log({ module: 'system', action: 'siem_recovered', actorType: 'system', severity: 5 });
        });
        sent += rows.length;
        if (rows.length < BATCH) break;
      }
    } finally { if (mine) await c.siemConfig.updateMany({ where: { id: 1, leaseUntil: mine }, data: { leaseUntil: null } }); }
    return sent;
  }
  /** Nova tentativa em 1, 2, 4 minutos, até uma por hora. A trilha registra o começo da falha, não cada tentativa. */
  private async failed(ids: bigint[], attempts: number, code: SiemFailure, already: boolean): Promise<void> {
    const wait = Math.min(60, 2 ** Math.min(attempts, 6)) * 60_000;
    await this.db.tx(async (tx, log) => {
      await tx.siemOutbox.updateMany({ where: { eventId: { in: ids } }, data: { attempts: attempts + 1, nextTryAt: new Date(Date.now() + wait) } });
      await tx.siemConfig.update({ where: { id: 1 }, data: { lastErrorAt: new Date(), lastError: code, failing: true } });
      if (!already) log({ module: 'system', action: 'siem_failed', actorType: 'system', result: 'error', reason: code, severity: 8 });
    });
  }
  async cleanup(): Promise<void> {
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000), on = (await this.db.client.siemConfig.findUnique({ where: { id: 1 }, select: { enabled: true } }))?.enabled ?? false;
    await this.db.client.siemOutbox.deleteMany({ where: on ? { deliveredAt: { lt: ago(KEEP_SENT_DAYS) } } : { OR: [{ deliveredAt: { not: null } }, { nextTryAt: { lt: ago(KEEP_OFF_DAYS) } }] } });
  }
}
