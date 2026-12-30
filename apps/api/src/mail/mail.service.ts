import { Inject, Injectable } from '@nestjs/common';
import { daysBetween, formatDay, fromDay, MAIL_TYPES, type MailFailure, type MailInput, type MailType, PAGE_SIZE, TIME_ZONE, today, translate } from '@csd/shared';
import { SessionService } from '../auth/session.service.js';
import { diff } from '../core/audit.js';
import { actor } from '../core/context.js';
import { Db, LOCKS, lock, type Prisma } from '../core/db.js';
import { ENV, type Env } from '../core/env.js';
import { conflict, invalid, refuse } from '../core/errors.js';
import { type Credential, MailError, type Outgoing, readCredential, sendGraph } from './graph.js';
import { MailOccasions, type Occasion } from './occasions.js';

/** Espera, em minutos, antes de cada nova tentativa. Depois da última, o administrador é avisado. */
export const RETRY_MINUTES = [1, 5, 15, 60, 240];
export const DIGEST_HOUR = 8, MAIL_CERT_DAYS = 30;
const STUCK = 10 * 60_000, KEEP_MESSAGE_DAYS = 90, KEEP_ITEM_DAYS = 730, DAY = 86_400_000;
const HOUR = new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, hour: '2-digit', hourCycle: 'h23' });
type Config = NonNullable<Awaited<ReturnType<Db['client']['mailConfig']['findUnique']>>>;
type Queued = Prisma.MailMessageGetPayload<{ include: { items: true } }>;
interface Prepared { to: string; text: { subject: string; body: string } }
const say = (k: Parameters<typeof translate>[1], p?: Record<string, string | number>) => translate('pt-BR', k, p);

/** Avisos de prazo por e-mail, a partir de uma fila. Uma falha aqui nunca impede a ação da pessoa no sistema. */
@Injectable()
export class MailService {
  private readonly real: boolean;
  private readonly credential: Credential | null;
  /** Trocado nos testes: nenhum teste fala com a Microsoft. */
  deliver = (m: Outgoing): Promise<void> => sendGraph(this.credential!, m);
  constructor(@Inject(Db) private readonly db: Db, @Inject(ENV) private readonly env: Env, @Inject(SessionService) private readonly sessions: SessionService, @Inject(MailOccasions) private readonly occasions: MailOccasions) {
    this.real = env.MAIL_MODE === 'graph'; this.credential = env.MAIL_CERTIFICATE ? readCredential(env.MAIL_CERTIFICATE) : null;
  }
  private config() { return this.db.client.mailConfig.findUnique({ where: { id: 1 } }); }
  /** Sem domínio autorizado, nada sai. O envio real também precisa da conta e do aplicativo. */
  private ready(c: Config | null): c is Config { return !!c?.domains.length && (!this.real || !!(c.sender && c.tenantId && c.clientId)); }
  certificate(): { validTo: string; days: number } | null { if (!this.credential) return null; const validTo = today(new Date(this.credential.cert.validTo)); return { validTo, days: daysBetween(today(), validTo) }; }

  async view() {
    const c = await this.config();
    return { real: this.real, ready: this.ready(c), version: c?.version ?? 0, config: { sender: c?.sender ?? '', tenantId: c?.tenantId ?? '', clientId: c?.clientId ?? '', domains: c?.domains ?? [], types: c ? (c.types as MailType[]) : [...MAIL_TYPES] }, certificate: this.certificate(), pending: await this.db.client.mailMessage.count({ where: { status: { in: ['QUEUED', 'SENDING'] } } }) };
  }
  async save(d: MailInput): Promise<void> {
    const { version, ...next } = d;
    if (this.real && next.domains.length) { const missing = (['sender', 'tenantId', 'clientId'] as const).filter((f) => !next[f]); if (missing.length) throw invalid(missing.map((field) => ({ field, code: 'REQUIRED' }))); }
    await this.db.tx(async (tx, log) => {
      await lock(tx, LOCKS.mail);
      const cur = await tx.mailConfig.findUnique({ where: { id: 1 } }); if ((cur?.version ?? 0) !== version) throw conflict();
      const data = { ...next, updatedBy: actor().userId, updatedAt: new Date() }, show = (x: typeof next) => ({ sender: x.sender, tenantId: x.tenantId, clientId: x.clientId, domains: x.domains, types: x.types });
      await tx.mailConfig.upsert({ where: { id: 1 }, create: { id: 1, ...data, version: 1 }, update: { ...data, version: { increment: 1 } } });
      log({ module: 'admin', action: 'mail_changed', entityType: 'mail_config', entityId: 1, ...diff(cur ? show(cur as unknown as typeof next) : null, show(next)), severity: 7 });
    });
  }
  /** Últimos envios. O texto só existe no envio simulado. */
  async history(page: number) {
    const [total, rows] = await Promise.all([this.db.client.mailMessage.count(), this.db.client.mailMessage.findMany({ orderBy: { id: 'desc' }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE, include: { items: { select: { type: true } } } })]);
    const people = new Map((await this.db.client.appUser.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, select: { id: true, name: true, email: true } })).map((u) => [u.id, u]));
    return { total, items: rows.map((r) => ({ id: r.id, kind: r.kind, status: r.status, attempts: r.attempts, at: r.finishedAt ?? r.createdAt, error: r.error, userId: r.userId, name: people.get(r.userId)?.name ?? null, email: r.body === null ? null : (people.get(r.userId)?.email ?? null), types: [...new Set(r.items.map((i) => i.type))], subject: r.subject, body: r.body })) };
  }
  private refusal(email: string | null, c: Config): MailFailure | null { return !email ? 'NO_ADDRESS' : c.domains.includes(email.slice(email.lastIndexOf('@') + 1).toLowerCase()) ? null : 'DOMAIN'; }

  /** Envia agora para a própria pessoa. */
  async test(): Promise<void> {
    const c = await this.config(), { userId } = actor(); if (!this.ready(c)) throw refuse('MAIL_NOT_SET');
    const email = userId ? ((await this.db.client.appUser.findUnique({ where: { id: userId }, select: { email: true } }))?.email ?? null) : null, subject = say('mail.testSubject'), body = `${say('mail.testBody')}\n\n${say('mail.footer')}`;
    let error = this.refusal(email, c); if (!error && this.real) error = await this.attempt({ sender: c.sender, tenantId: c.tenantId, clientId: c.clientId, to: email!, subject, body });
    await this.db.tx(async (tx, log) => {
      if (userId) await tx.mailMessage.create({ data: { userId, kind: 'TEST', status: error ? (error === 'DOMAIN' || error === 'NO_ADDRESS' ? 'REFUSED' : 'FAILED') : this.real ? 'SENT' : 'SIMULATED', attempts: 1, finishedAt: new Date(), error, ...(this.real || error ? {} : { subject, body }) } });
      log({ module: 'admin', action: 'mail_tested', entityType: 'app_user', ...(userId ? { entityId: userId } : {}), after: { simulated: !this.real }, ...(error ? { result: 'error' as const, reason: error, severity: 6 } : { severity: 5 }) });
    });
    if (error) throw refuse(`MAIL_${error}`);
  }
  private async attempt(m: Outgoing): Promise<MailFailure | null> { try { await this.deliver(m); return null; } catch (e) { return e instanceof MailError ? e.code : 'CONNECT'; } }

  /** A cada minuto: o que é imediato, o e-mail diário depois das 8 horas e a fila. */
  async run(now = new Date()): Promise<void> {
    const c = await this.config(); if (!this.ready(c)) return;
    // Só procura etapa nova ou devolução quando algum registro mudou. A folga cobre a gravação que terminou durante a busca anterior.
    const [d, a] = await Promise.all([this.db.client.dpia.aggregate({ _max: { updatedAt: true } }), this.db.client.activity.aggregate({ _max: { updatedAt: true } })]), last = Math.max(d._max.updatedAt?.getTime() ?? 0, a._max.updatedAt?.getTime() ?? 0);
    if (!c.scannedAt || last > c.scannedAt.getTime() - 120_000) { await this.collect('NOTICE', c); await this.db.client.mailConfig.update({ where: { id: 1 }, data: { scannedAt: now } }); }
    // O dia só é marcado no fim: se o servidor cair no meio, a próxima rodada completa quem faltou, sem repetir ninguém.
    const day = fromDay(today(now));
    if (Number(HOUR.format(now)) >= DIGEST_HOUR && (!c.digestDay || c.digestDay < day)) { await this.collect('DIGEST', c); await this.db.client.mailConfig.update({ where: { id: 1 }, data: { digestDay: day } }); }
    await this.flush();
  }
  /** Coloca na fila uma mensagem por pessoa, só com o que ela ainda não recebeu. */
  async collect(kind: 'NOTICE' | 'DIGEST', c: Config): Promise<void> {
    const emails = new Map((await this.db.client.appUser.findMany({ where: { active: true, deletedAt: null }, select: { id: true, email: true } })).map((u) => [u.id, u.email]));
    for (const p of await this.sessions.everyone()) {
      if (!p.access.roleIds.length) continue;
      const due = (await this.occasions.of(p.id, p.access)).filter((o) => o.now === (kind === 'NOTICE') && c.types.includes(o.type)); if (!due.length) continue;
      const error = this.refusal(emails.get(p.id) ?? null, c);
      await this.db.tx(async (tx, log) => {
        await lock(tx, LOCKS.mail);
        const had = new Set((await tx.mailItem.findMany({ where: { userId: p.id, key: { in: due.map((o) => o.key) } }, select: { key: true } })).map((i) => i.key)), fresh = due.filter((o) => !had.has(o.key)); if (!fresh.length) return;
        const { id } = await tx.mailMessage.create({ data: { userId: p.id, kind, status: error ? 'REFUSED' : 'QUEUED', error, finishedAt: error ? new Date() : null } });
        await tx.mailItem.createMany({ data: fresh.map((o) => ({ userId: p.id, key: o.key, messageId: id, type: o.type, ref: o.ref })) });
        if (error) log({ module: 'system', action: 'mail_refused', actorType: 'system', entityType: 'app_user', entityId: p.id, result: 'denied', reason: error, after: { types: typesOf(fresh) }, severity: 5 });
      });
    }
  }
  /** Envia o que está na fila. Cada mensagem é reservada antes do envio, para dois servidores não mandarem a mesma. */
  async flush(limit = 200): Promise<void> {
    const c = await this.config(), db = this.db.client; if (!this.ready(c)) return;
    // Reservada e sem resultado: o servidor caiu no meio do envio. Pode ter saído, por isso não é repetida.
    const stuck = await db.mailMessage.findMany({ where: { status: 'SENDING', nextTryAt: { lt: new Date(Date.now() - STUCK) } }, include: { items: true } });
    for (const m of stuck) await this.finish(m, 'FAILED', 'INTERRUPTED');
    for (const m of await db.mailMessage.findMany({ where: { status: 'QUEUED', nextTryAt: { lte: new Date() } }, orderBy: { id: 'asc' }, take: limit, include: { items: true } })) {
      const { count } = await db.mailMessage.updateMany({ where: { id: m.id, status: 'QUEUED' }, data: { status: 'SENDING', nextTryAt: new Date(), attempts: { increment: 1 } } }); if (!count) continue;
      const cur = { ...m, attempts: m.attempts + 1 }; let out: Prepared | null;
      // Antes da entrega, uma falha devolve a mensagem à fila. Depois dela, não: poderia sair duas vezes.
      try { out = await this.prepare(cur, c); } catch (e) { await db.mailMessage.updateMany({ where: { id: m.id, status: 'SENDING' }, data: { status: 'QUEUED', nextTryAt: new Date(Date.now() + 60_000) } }); throw e; }
      if (out) await this.send(cur, c, out);
    }
  }
  /** A permissão e o registro são conferidos de novo: a pessoa pode ter saído, ou outra já resolveu. */
  private async prepare(m: Queued, c: Config): Promise<Prepared | null> {
    const u = await this.db.client.appUser.findFirst({ where: { id: m.userId, active: true, deletedAt: null }, select: { email: true, groups: true } }), access = u && (await this.sessions.access(u.groups));
    const list = access?.roleIds.length ? (await this.occasions.of(m.userId, access)).filter((o) => c.types.includes(o.type) && m.items.some((i) => i.type === o.type && i.ref === o.ref)) : [];
    if (!u || !list.length) { await this.finish(m, 'CANCELED', null); return null; }
    const refused = this.refusal(u.email, c); if (refused) { await this.finish(m, 'REFUSED', refused); return null; }
    return { to: u.email!, text: this.compose(list) };
  }
  private async send(m: Queued, c: Config, { to, text }: Prepared): Promise<void> {
    if (!this.real) { await this.finish(m, 'SIMULATED', null, text); return; }
    const error = await this.attempt({ sender: c.sender, tenantId: c.tenantId, clientId: c.clientId, to, ...text }), wait = (RETRY_MINUTES[m.attempts - 1] ?? 0) * 60_000;
    if (!error) { await this.finish(m, 'SENT', null); return; }
    if (!wait) { await this.finish(m, 'FAILED', error); return; }
    await this.db.client.mailMessage.update({ where: { id: m.id }, data: { status: 'QUEUED', error, nextTryAt: new Date(Date.now() + wait) } });
  }
  /** A trilha guarda tipo de aviso, número de quem recebe e resultado. Nunca o texto nem o endereço. */
  private async finish(m: { id: number; userId: number; attempts: number; items: { type: string }[] }, status: 'SENT' | 'SIMULATED' | 'FAILED' | 'REFUSED' | 'CANCELED', error: MailFailure | null, text?: { subject: string; body: string }): Promise<void> {
    await this.db.tx(async (tx, log) => {
      const { count } = await tx.mailMessage.updateMany({ where: { id: m.id, status: 'SENDING' }, data: { status, error, finishedAt: new Date(), ...text } }); if (!count) return;
      const after = { types: typesOf(m.items), attempts: m.attempts, status }, base = { module: 'system' as const, actorType: 'system' as const, entityType: 'app_user', entityId: m.userId, after };
      if (status === 'FAILED') log({ ...base, action: 'mail_failed', result: 'error', reason: error!, severity: 6 }); else if (status === 'REFUSED') log({ ...base, action: 'mail_refused', result: 'denied', reason: error!, severity: 5 }); else log({ ...base, action: 'mail_sent', severity: 2 });
    });
  }
  /** Tipo de aviso, código do registro, prazo e link. Sem nome de atividade, de pessoa ou de titular. O link só abre com a entrada no sistema. */
  private compose(list: Occasion[]): { subject: string; body: string } {
    const line = (o: Occasion) => `- ${say(`mail.${o.type}`)}: ${o.code}${o.due ? `. ${say('mail.due', { day: formatDay(o.due) })}` : ''}\n  ${this.env.APP_BASE_URL}${o.path}`;
    return { subject: list.length === 1 ? `CSD Privacy: ${say(`mail.${list[0]!.type}`)}` : say('mail.subject', { count: list.length }), body: `${say('mail.intro')}\n\n${list.map(line).join('\n\n')}\n\n${say('mail.footer')}` };
  }
  /** Para o aviso dentro do sistema: falhas definitivas dos últimos 7 dias. */
  async failures(): Promise<{ count: number; last: number }> {
    const r = await this.db.client.mailMessage.aggregate({ where: { status: 'FAILED', kind: { not: 'TEST' }, finishedAt: { gt: new Date(Date.now() - 7 * DAY) } }, _count: { _all: true }, _max: { id: true } });
    return { count: r._count._all, last: r._max.id ?? 0 };
  }
  async cleanup(): Promise<void> {
    await this.db.client.mailMessage.deleteMany({ where: { finishedAt: { lt: new Date(Date.now() - KEEP_MESSAGE_DAYS * DAY) } } });
    await this.db.client.mailItem.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - KEEP_ITEM_DAYS * DAY) } } });
  }
}
const typesOf = (l: { type: string }[]): string[] => [...new Set(l.map((i) => i.type))];
