import { Inject, Injectable } from '@nestjs/common';
import { ACCEPTANCE_WARNING_DAYS, addDays, daysBetween, fromDay, type NotificationType, OPEN_REQUEST_STATUS, today, toDay } from '@csd/shared';
import type { Scope } from '../auth/access.js';
import { certInfo } from '../auth/saml.service.js';
import { actor } from '../core/context.js';
import { Db } from '../core/db.js';
import { Params } from '../core/params.js';
import { DpiaService, substituteOff } from '../dpia/dpia.service.js';
import { dpiaIn } from '../dpia/link.js';
import { InventoryReader, TRANSFER_PENDING, TRANSFER_UNKNOWN, WITHOUT_DPIA } from '../inventory/reader.js';
import { MAIL_CERT_DAYS, MailService } from '../mail/mail.service.js';
import { protocol, RequestsService } from '../requests/requests.service.js';

export interface Notice { key: string; type: NotificationType; variant: string; path: string; params: Record<string, string | number>; read: boolean }
const CERT_DAYS = 30;
/** Recusas que, repetidas, indicam tentativa de invasão. */
const ALERTS: Record<'signin' | 'access', string[]> = { signin: ['login_failure', 'root_login', 'reauth'], access: ['access_denied', 'csrf_failure', 'record_unavailable'] };

@Injectable()
export class DashboardService {
  constructor(@Inject(Db) private readonly db: Db, @Inject(Params) private readonly params: Params, @Inject(InventoryReader) private readonly reader: InventoryReader, @Inject(DpiaService) private readonly dpias: DpiaService, @Inject(RequestsService) private readonly requests: RequestsService, @Inject(MailService) private readonly mail: MailService) {}

  /** Cada bloco só aparece para quem consulta o módulo de origem. */
  async summary() {
    const { access } = actor(), l = access.levels, scope = access.view.inventory;
    const [requests, inventory, dpia, top, withoutDpia] = await Promise.all([
      l.requests ? this.requests.stats() : null, l.inventory ? this.inventory(scope) : null, l.dpia ? this.dpias.stats() : null,
      l.lookup && l.inventory ? this.reader.items(scope, ['personalData', 'systems']) : null, l.dpia && l.inventory ? this.reader.matching(scope, WITHOUT_DPIA) : null,
    ]);
    return { requests, inventory, dpia: dpia && { ...dpia, withoutDpia }, rankings: top ? { personalData: top.personalData!.slice(0, 5), systems: top.systems!.slice(0, 5) } : null };
  }
  private async inventory(scope: Scope) {
    const legit = await this.db.client.optionItem.findUnique({ where: { marker: 'legitimateInterest' }, select: { id: true } });
    const [totals, transfer, sensitive, legitimateInterest] = await Promise.all([this.reader.totals(scope), this.reader.matching(scope, TRANSFER_PENDING), this.reader.count(scope, { field: 'sensitiveData' }), legit ? this.reader.count(scope, { field: 'legalBases', itemId: legit.id }) : 0]);
    return { ...totals, transfer, sensitive, legitimateInterest, legitimateInterestId: legit?.id ?? null };
  }

  /** Avisos calculados na leitura, a partir do estado e da permissão de agora. */
  async notices(): Promise<Notice[]> {
    const { access, userId, session } = actor(), c = this.db.client, on = await this.params.get('notifications'), now = today(), out: Omit<Notice, 'read'>[] = [];
    const add = (type: NotificationType, id: string | number, stamp: string | number, path: string, params: Notice['params'], variant = '') => out.push({ key: `${type}:${id}:${stamp}`, type, variant, path, params });
    if (on.requestDue && access.levels.requests) {
      const { alertDays } = await this.params.get('requests');
      for (const r of await c.subjectRequest.findMany({ where: { status: { in: [...OPEN_REQUEST_STATUS] }, dueDate: { lte: fromDay(addDays(now, alertDays)) } }, orderBy: { dueDate: 'asc' }, take: 100 })) {
        const d = daysBetween(now, toDay(r.dueDate)); add('requestDue', r.id, toDay(r.dueDate) + (d < 0 ? 'v' : ''), `/titulares/${r.id}`, { protocol: protocol(r.id), days: Math.abs(d) }, d < 0 ? 'late' : '');
      }
    }
    const seen = dpiaIn(access.view.dpia), decides = access.caps.approveDpia && access.levels.dpia && !substituteOff(await this.params.get('officer'), userId);
    if (on.dpiaPending && decides) for (const d of await c.dpia.findMany({ where: { AND: [seen], current: true, status: 'PENDING', OR: [{ submittedBy: null }, { submittedBy: { not: userId } }] }, orderBy: { submittedAt: 'asc' }, take: 100 })) add('dpiaPending', d.id, d.version, `/dpias/${d.id}`, { name: d.activityName });
    if (access.levels.dpia && (on.riskAnalysis || on.riskAcceptance || on.acceptanceDue)) for (const d of await this.dpias.inRisk()) {
      if (on.riskAnalysis && d.can.analyze) add('riskAnalysis', d.id, d.revision, `/dpias/${d.id}`, { name: d.activityName });
      if (on.riskAcceptance && d.can.accept) add('riskAcceptance', d.id, d.revision, `/dpias/${d.id}`, { name: d.activityName });
      // O aviso volta a aparecer a 7 dias e no vencimento.
      const days = d.reassessDays; if (!on.acceptanceDue || days === null || days > ACCEPTANCE_WARNING_DAYS || !(access.caps.analyzeRisk || decides || d.acceptedBy === userId)) continue;
      add('acceptanceDue', d.id, `${d.reassessOn}:${days < 0 ? 'v' : days <= 7 ? 7 : ACCEPTANCE_WARNING_DAYS}`, `/dpias/${d.id}`, { name: d.activityName, days: Math.abs(days) }, days < 0 ? 'late' : '');
    }
    // Sem ninguém para aceitar, o DPIA fica parado. Só o administrador resolve, por isso o aviso não é desligável.
    if (access.levels.admin === 2) for (const d of await this.dpias.withoutAcceptor()) add('riskNoAcceptor', d.id, '', '/administracao/seguranca', { id: d.id, department: d.department });
    // "Ainda não sei": o Encarregado define a garantia com quem preencheu.
    if (on.transferUnknown && decides && access.levels.inventory) for (const a of (await this.reader.lines(access.view.inventory, TRANSFER_UNKNOWN)).slice(0, 100)) add('transferUnknown', a.id, a.version, `/inventario/${a.id}`, { name: a.name });
    // A atividade passou a "Não requer", mas o DPIA já tinha sido enviado ou aprovado.
    if (on.dpiaDivergence && decides) for (const d of await c.dpia.findMany({ where: { AND: [seen], current: true, status: { notIn: ['DRAFT', 'CANCELED'] }, activity: { dpiaNeed: 'NOT_REQUIRED' } }, orderBy: { id: 'desc' }, take: 100 })) add('dpiaDivergence', d.id, d.version, `/dpias/${d.id}`, { name: d.activityName });
    if (on.dpiaDraft && access.levels.dpia && userId) for (const d of await c.dpia.findMany({ where: { AND: [seen], current: true, status: 'DRAFT', createdBy: userId }, orderBy: { id: 'desc' }, take: 100 })) add('dpiaDraft', d.id, '', `/dpias/${d.id}`, { name: d.activityName });
    // A devolução avisa quem fez o envio. Se essa pessoa saiu do sistema, avisa quem pode corrigir.
    const active = new Set((on.returned ? await c.appUser.findMany({ where: { active: true, deletedAt: null }, select: { id: true } }) : []).map((u) => u.id)), mine = (author: number | null) => author === userId || author === null || !active.has(author);
    if (on.returned && access.levels.dpia === 2) for (const d of (await c.dpia.findMany({ where: { AND: [dpiaIn(access.edit.dpia)], current: true, status: 'RETURNED', OR: [{ submittedBy: null }, { submittedBy: userId }, { submittedBy: { notIn: [...active] } }] }, take: 100 }))) add('returned', `d${d.id}`, d.version, `/dpias/${d.id}`, { name: d.activityName }, 'dpia');
    if (access.levels.inventory === 2) {
      const { reviewWarningDays } = await this.params.get('deadlines');
      for (const a of await this.reader.due(access.edit.inventory)) {
        if (a.status === 'RETURNED') { if (on.returned && mine(a.editedBy)) add('returned', `a${a.id}`, a.version, `/inventario/${a.id}`, { name: a.name }, 'activity'); }
        else if (on.reviewDue && a.expiresInDays !== null && a.expiresInDays <= reviewWarningDays) add('reviewDue', a.id, `${a.reviewedAt}${a.expiresInDays < 0 ? 'v' : ''}`, `/inventario/${a.id}`, { name: a.name, days: Math.abs(a.expiresInDays) }, a.expiresInDays < 0 ? 'late' : '');
      }
    }
    if (access.levels.admin === 2 && on.certificateDue) {
      const sso = await c.ssoConfig.findFirst({ where: { status: 'ACTIVE' } });
      for (const cert of sso?.certificates ?? []) { const i = certInfo(cert), days = daysBetween(now, i.validTo.slice(0, 10)); if (days <= CERT_DAYS) add('certificateDue', i.fingerprint.slice(0, 17), days < 0 ? 'v' : 'a', '/administracao/autenticacao', { days: Math.abs(days) }, days < 0 ? 'late' : ''); }
    }
    if (access.levels.admin) {
      const siem = await c.siemConfig.findUnique({ where: { id: 1 }, select: { enabled: true, failing: true, lastDeliveryAt: true, version: true } });
      if (siem?.enabled && siem.failing) add('siemFailed', siem.version, siem.lastDeliveryAt?.toISOString() ?? '', '/administracao/seguranca?aba=siem', {});
      const lost = await this.mail.failures(), cert = this.mail.certificate();
      if (lost.count) add('mailFailed', lost.last, '', '/administracao/notificacoes', { count: lost.count });
      if (cert && cert.days <= MAIL_CERT_DAYS) add('mailCertificate', cert.validTo, cert.days < 0 ? 'v' : 'a', '/administracao/notificacoes', { days: Math.abs(cert.days) }, cert.days < 0 ? 'late' : '');
    }
    if (access.levels.audit || access.levels.admin) {
      const since = new Date(Date.now() - 7 * 86_400_000);
      for (const e of await c.auditEvent.findMany({ where: { timestampUtc: { gt: since }, OR: [{ action: 'root_login', result: 'success' }, { action: 'audit_chain_checked', result: 'error' }] }, orderBy: { id: 'desc' }, take: 20 })) {
        if (e.action === 'root_login' && session.kind === 'root') continue;
        add(e.action === 'root_login' ? 'rootUsed' : 'auditChain', String(e.id), '', access.levels.audit ? '/administracao/trilha' : '/administracao', { at: e.timestampUtc.toISOString() });
      }
    }
    if (access.levels.audit) for (const a of await this.repeated()) add('securityAlert', a.kind, a.stamp, a.path, a.params, a.kind);
    const read = userId ? new Set((await c.notification.findMany({ where: { userId, key: { in: out.map((n) => n.key) } } })).map((n) => n.key)) : new Set<string>();
    return out.map((n) => ({ ...n, read: read.has(n.key) })).sort((a, b) => Number(a.read) - Number(b.read));
  }
  /** Tentativas repetidas da mesma origem. O aviso volta a aparecer quando a quantidade dobra. */
  private async repeated() {
    const { alertAttempts, alertHours } = await this.params.get('audit'), out: { kind: 'signin' | 'access'; stamp: string; path: string; params: Notice['params'] }[] = [];
    const rows = await this.db.client.auditEvent.groupBy({ by: ['action', 'ip', 'actorUserId'], _count: { _all: true }, where: { timestampUtc: { gt: new Date(Date.now() - alertHours * 3_600_000) }, result: 'denied', action: { in: Object.values(ALERTS).flat() } } });
    for (const kind of ['signin', 'access'] as const) {
      const by = new Map<string, number>(); for (const r of rows) if (ALERTS[kind].includes(r.action)) { const k = `${r.ip ?? ''}|${kind === 'signin' ? '' : (r.actorUserId ?? '')}`; by.set(k, (by.get(k) ?? 0) + r._count._all); }
      const max = Math.max(0, ...by.values()); if (max < alertAttempts) continue;
      out.push({ kind, stamp: `${today()}:${Math.floor(Math.log2(max / alertAttempts))}`, path: `/administracao/trilha?result=denied${kind === 'signin' ? '&module=auth' : ''}`, params: { count: max, hours: alertHours } });
    }
    return out;
  }
  async markRead(keys: string[]): Promise<void> {
    const { userId } = actor(); if (!userId) return;
    const mine = new Set((await this.notices()).map((n) => n.key));
    await this.db.client.notification.createMany({ data: keys.filter((k) => mine.has(k)).map((key) => ({ userId, key })), skipDuplicates: true });
  }
}
