import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { DPIA_OPTION_FIELDS, FIELDS, type FieldModule, type FormConfig, isMessageKey, type Locale, maskHolderData, type MessageKey, TIME_ZONE, translate } from '@csd/shared';
import { AuditService } from '../admin/audit.service.js';
import { BrandService } from '../admin/brand.service.js';
import { OptionsService } from '../admin/options.service.js';
import { type Access, inScope } from '../auth/access.js';
import { actor, requestContext, type SessionInfo } from '../core/context.js';
import { sha256 } from '../core/crypto.js';
import { Db } from '../core/db.js';
import { notFound, refuse } from '../core/errors.js';
import { DpiaService } from '../dpia/dpia.service.js';
import { type ExportResult, ExportService, PDF_MIME } from '../exports/export.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { type Block, renderDossier } from './dossier-pdf.js';

type Activity = Awaited<ReturnType<InventoryService['detail']>>;
type Dpia = Awaited<ReturnType<DpiaService['detail']>>;
type Custom = { fieldId: number; text: string | null; item: { name: string } | null }[];
interface Order { activityId: number; userId: number | null; userName: string | null; access: Access; locale: Locale; sessionRef: string }
export const dossierNumber = (d: { id: number; createdAt: Date }): string => `DOS-${d.createdAt.getUTCFullYear()}-${String(d.id).padStart(6, '0')}`;
/** Pareceres e decisões da parte 5. O envio e o cadastro aparecem no histórico. */
const DECIDED = ['APPROVED', 'ADJUSTED', 'RETURNED', 'RISK_FAVORABLE', 'RISK_UNFAVORABLE', 'RISK_ACCEPTED', 'RISK_REFUSED'];
const REVIEW: Record<string, MessageKey> = { CREATED: 'history.created', UPDATED: 'history.updated', IMPORTED: 'history.imported', CONFIRMED: 'history.confirmed', RETURNED: 'history.returned' };

/** Um PDF com toda a história de uma atividade. O sistema guarda só o número e o código de conferência. */
@Injectable()
export class DossierService implements OnModuleInit {
  constructor(@Inject(Db) private readonly db: Db, @Inject(ExportService) private readonly exports: ExportService, @Inject(InventoryService) private readonly inventory: InventoryService, @Inject(DpiaService) private readonly dpias: DpiaService,
    @Inject(OptionsService) private readonly options: OptionsService, @Inject(AuditService) private readonly audit: AuditService, @Inject(BrandService) private readonly brand: BrandService) {}
  onModuleInit(): void { this.exports.register('dossier', (p, fileId) => this.build(p as unknown as Order, fileId)); }

  /** Pedido feito na atividade. Exige ver o inventário e os DPIAs do departamento: o dossiê traz os dois. */
  async request(activityId: number, locale: Locale): Promise<{ id: string }> {
    const { access, userId, session } = actor(), a = await this.db.client.activity.findUnique({ where: { id: activityId }, select: { process: { select: { departmentId: true } } } });
    if (!a || !inScope(access.view.inventory, a.process.departmentId)) throw notFound();
    if (!inScope(access.view.dpia, a.process.departmentId)) throw notFound();
    const order: Order = { activityId, userId, userName: session.userName, access, locale, sessionRef: session.id };
    return this.exports.request('dossier', order as unknown as Record<string, unknown>, `CSD_Privacy_dossie_atividade_${activityId}.pdf`, PDF_MIME, { module: 'inventory', action: 'dossier_requested', entityType: 'activity', entityId: activityId });
  }
  async requestFromDpia(dpiaId: number, locale: Locale): Promise<{ id: string }> {
    const d = await this.dpias.detail(dpiaId); if (!d.activity) throw refuse('DOSSIER_UNLINKED');
    return this.request(d.activity.id, locale);
  }
  /** Compara e descarta. O arquivo recebido não é gravado. */
  async check(raw: unknown): Promise<{ ok: boolean; number: string | null; at: Date | null; by: string | null }> {
    if (!Buffer.isBuffer(raw) || !raw.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw refuse('DOSSIER_FILE');
    const code = sha256(raw), d = await this.db.client.dossier.findUnique({ where: { sha256: code } });
    await this.db.log({ module: 'inventory', action: 'dossier_checked', ...(d ? { entityType: 'dossier', entityId: d.id } : {}), after: { match: !!d, sha256: code }, severity: 3 });
    return d ? { ok: true, number: dossierNumber(d), at: d.createdAt, by: d.createdBy ? ((await this.db.client.appUser.findUnique({ where: { id: d.createdBy }, select: { name: true } }))?.name ?? null) : null } : { ok: false, number: null, at: null, by: null };
  }

  private async build(o: Order, fileId: string): Promise<ExportResult> {
    const row = await this.db.client.dossier.create({ data: { createdBy: o.userId } }), number = dossierNumber(row);
    try {
      const body = await requestContext.run({ requestId: '', ip: '', userAgent: '', method: '', route: '', session: { id: o.sessionRef, kind: 'sso', userId: o.userId, userName: o.userName } as SessionInfo, access: o.access }, () => this.render(o, number, row.createdAt)), code = sha256(body);
      await this.db.tx(async (tx, log) => {
        await tx.dossier.update({ where: { id: row.id }, data: { sha256: code } }); await tx.exportFile.updateMany({ where: { id: fileId }, data: { dossierId: row.id } });
        log({ module: 'inventory', action: 'dossier_generated', entityType: 'activity', entityId: o.activityId, actorUserId: o.userId, actorType: 'user', after: { number, sha256: code }, severity: 5 });
      });
      return { body, mime: PDF_MIME };
    } catch (e) { await this.db.client.dossier.deleteMany({ where: { id: row.id, sha256: null } }); throw e; }
  }

  private async render(o: Order, number: string, issued: Date): Promise<Buffer> {
    const t = (k: MessageKey, v?: Record<string, string | number>) => translate(o.locale, k, v), dyn = (k: string) => (isMessageKey(k) ? t(k) : k), c = this.db.client;
    const day = (d: string | null | undefined) => (d ? new Intl.DateTimeFormat(o.locale, { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(`${d.slice(0, 10)}T00:00:00Z`)) : '—');
    const time = (d: Date) => new Intl.DateTimeFormat(o.locale, { timeZone: TIME_ZONE, dateStyle: 'short', timeStyle: 'medium' }).format(d), yn = (v: boolean | null) => (v === null ? '—' : t(v ? 'ui.yes' : 'ui.no'));
    const a = await this.inventory.detail(o.activityId), [invCfg, dpiaCfg] = await Promise.all([this.options.formConfig('inventory'), this.options.formConfig('dpia')]);
    // O cancelado não é "o DPIA da atividade", mas continua no histórico e explica por que não há outro.
    const all = await c.dpia.findMany({ where: { activityId: o.activityId }, orderBy: { id: 'asc' }, select: { id: true, current: true, status: true } }), liveId = all.findLast((d) => d.current && d.status !== 'CANCELED')?.id ?? null;
    const dpia = liveId ? await this.dpias.detail(liveId) : null, versions: Dpia[] = []; if (dpia) for (const r of dpia.revisions) versions.push(r.id === dpia.id ? dpia : await this.dpias.detail(r.id));
    const canceled: Dpia[] = []; for (const d of all.filter((x) => x.status === 'CANCELED')) canceled.push(await this.dpias.detail(d.id));
    const chain = await this.audit.checkChain(), ids = [...new Set([...all.map((d) => d.id), ...versions.map((d) => d.id)])].map(String);
    const linked = await c.auditEvent.findMany({ where: { OR: [{ entityType: 'activity', entityId: String(o.activityId) }, { entityType: 'dpia', entityId: { in: ids } }] }, orderBy: { id: 'asc' }, select: { timestampUtc: true, action: true, actorUserId: true, actorType: true, actorRoles: true, result: true, entityType: true, entityId: true } });
    const names = new Map((await c.appUser.findMany({ where: { id: { in: [...new Set(linked.flatMap((e) => e.actorUserId ?? []))] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    const events = linked.filter((e) => e.action !== 'record_viewed');
    /** Perfil de quem decidiu, como estava na hora, tirado da trilha. */
    const roles = (by: number | null, at: Date, type: string) => { const near = events.filter((e) => e.actorUserId === by && e.entityType === type && Math.abs(e.timestampUtc.getTime() - at.getTime()) < 60_000); return near[0]?.actorRoles.join(', ') ?? ''; };
    const person = (name: string | null, by: number | null, at: Date, type: string) => { const r = roles(by, at, type), n = name ?? (by ? t('dossier.person', { id: by }) : t('ui.unknown')); return r ? `${n} (${r})` : n; };
    const need = dyn(`dpiaNeed.${a.dpiaNeed}`), risk = (r: { name: string } | null) => r?.name ?? '—';

    // Pendência de decisão também aparece na parte 5, com moldura.
    const waiting: string[] = [];
    if (dpia && !['APPROVED', 'ACCEPTED'].includes(dpia.status)) waiting.push(`DPIA: ${dyn(`status.dpia.${dpia.status}`)}`);
    if (dpia?.acceptance.without) waiting.push(t('dossier.withoutAcceptance')); if (dpia?.acceptance.missing) waiting.push(t('dossier.noAcceptor'));
    if (dpia && dpia.reassessDays !== null && dpia.reassessDays < 0) waiting.push(t('dossier.acceptanceExpired', { day: day(dpia.reassessOn) }));
    const pending: string[] = [];
    if (a.displayStatus !== 'REVIEWED') pending.push(`${t('dossier.activity')}: ${dyn(`status.activity.${a.displayStatus}`)}`);
    for (const g of a.transferPending) pending.push(t(g.kind === 'MISSING' ? 'transfer.pendingText' : g.kind === 'UNKNOWN' ? 'transfer.unknownText' : 'transfer.revokedText', { countries: g.country }));
    if (!dpia && a.dpiaNeed !== 'NOT_REQUIRED') pending.push(t('dossier.noDpiaPending', { need }));
    pending.push(...waiting);
    if (dpia?.changed.length) pending.push(t('dossier.changed', { fields: dpia.changed.map((f) => this.label(t, dpiaCfg, 'dpia', f)).join(', ') }));
    if (!chain.ok) pending.push(t('dossier.chainBroken'));
    const accepted = dpia?.history.findLast((h) => h.kind === 'RISK_ACCEPTED' && h.revision === dpia.revision), acceptance = !dpia ? '—' : dpia.status === 'ACCEPTED' ? t('dossier.acceptedUntil', { day: day(accepted?.reassessOn) }) : dpia.status === 'RISK_ACCEPTANCE' || dpia.status === 'RISK_ANALYSIS' ? dyn(`status.dpia.${dpia.status}`) : dpia.acceptance.without ? t('dossier.withoutAcceptance') : dpia.status === 'APPROVED' ? t('dossier.noAcceptance') : t('dossier.acceptanceLater');

    const dpiaBlocks: Block[] = [];
    if (dpia) {
      dpiaBlocks.push({ text: t('dossier.dpiaVersion', { id: dpia.id, n: dpia.revision, status: dyn(`status.dpia.${dpia.status}`) }) }, ...this.dpia(t, dpiaCfg, invCfg, dpia, day, yn), { heading: t('dossier.versions') });
      if (versions.length < 2) dpiaBlocks.push({ text: t('dossier.oneVersion') });
      else dpiaBlocks.push({ table: { head: [t('dossier.version'), t('ui.status'), t('dossier.whatChanged')], widths: [12, 22, 66], rows: versions.map((v, i) => [String(v.revision), dyn(`status.dpia.${v.status}`), i ? this.changes(t, dpiaCfg, versions[i - 1]!, v, day, yn) : t('dossier.firstVersion')]) } });
    } else dpiaBlocks.push({ text: t('dossier.noDpia') }, { facts: [[t('dossier.reason'), need]] });
    for (const d of canceled) dpiaBlocks.push({ facts: [[t('dossier.canceledDpia', { id: d.id }), d.history.findLast((h) => h.kind === 'CANCELED')?.opinion || t('decision.REPLACED')]] });

    const decided = (dpia ? dpia.history : []).filter((h) => DECIDED.includes(h.kind)), decisions: Block[] = decided.flatMap((h): Block[] => [{ heading: `${dyn(`decision.${h.kind}`)}. ${t('dossier.versionN', { n: h.revision })}` }, { facts: [[t('mailing.person'), person(h.by, h.byId, h.at, 'dpia') + (h.bySubstitute ? `, ${t('dpia.substitute')}` : '')], [t('audit.when'), time(h.at)],
      ...(h.level ? [[t('dpia.residual'), h.previous ? t('dpia.levelChange', { from: h.previous, to: h.level }) : h.level] as [string, string]] : []), [t('dossier.opinion'), h.opinion || t('dossier.noOpinion')], ...(h.conditions ? [[t('risk.conditions'), h.conditions] as [string, string]] : []), ...(h.reassessOn ? [[t('risk.reassessOn'), day(h.reassessOn)] as [string, string]] : [])] }]);
    if (!decisions.length) decisions.push({ text: t('dossier.noDecision') });
    for (const p of waiting) decisions.unshift({ warning: `${t('dossier.pending')}: ${p}` });

    const reviews = a.history.filter((h) => ['CONFIRMED', 'RETURNED'].includes(h.kind)), when = [{ facts: [[t('dossier.lastReview'), day(a.reviewedAt)], [t('review.validUntil'), day(a.validUntil)]] as [string, string][] }];
    const integrity: Block[] = [chain.ok ? { text: t('dossier.chainOk', { n: chain.checked, at: time(new Date()) }) } : { warning: t('dossier.chainBrokenAt', { id: chain.brokenAt ?? '', at: time(new Date()) }) }, { heading: t('dossier.check') }, { text: t('dossier.checkHow') }, { text: t('dossier.checkWhy') }];
    const mask = (b: Block): Block => JSON.parse(JSON.stringify(b), (_k, v: unknown) => (typeof v === 'string' ? maskHolderData(v) : v)) as Block;
    return renderDossier({
      title: t('dossier.title'), logo: await this.brand.image('logo'), footer: (p, n) => t('dossier.footer', { number, at: time(issued), page: p, pages: n }),
      cover: [...(chain.ok ? [] : [{ warning: t('dossier.chainBroken') }]), { facts: [[t('dossier.number'), number], [t('dossier.activity'), a.name], [t('ui.department'), a.departmentName], [t('dossier.process'), a.processName], [t('dossier.issued'), time(issued)], [t('dossier.by'), `${o.userName ?? t('ui.unknown')} (${o.access.roleNames.join(', ')})`]] as [string, string][] }, { text: t('dossier.asOf') }].map(mask),
      parts: [
        { title: `2. ${t('dossier.summary')}`, blocks: [{ facts: [[t('dossier.activityStatus'), dyn(`status.activity.${a.displayStatus}`)], [t('dossier.needsDpia'), need], [t('dossier.dpiaStatus'), dpia ? dyn(`status.dpia.${dpia.status}`) : t('dossier.noDpia')], [t('field.dpia.inherentRisk'), risk(dpia?.inherent ?? null)], [t('field.dpia.residualRisk'), risk(dpia?.residual ?? null)], [t('dossier.acceptance'), acceptance]] }, { heading: t('dossier.openItems') }, ...(pending.length ? pending.map((p) => ({ text: `• ${p}` })) : [{ text: t('dossier.noPending') }])] },
        { title: `3. ${t('dossier.part.activity')}`, blocks: this.activity(t, invCfg, a, yn) }, { title: `4. DPIA`, blocks: dpiaBlocks }, { title: `5. ${t('dossier.part.decisions')}`, blocks: decisions },
        { title: `6. ${t('dossier.part.reviews')}`, blocks: [...when, ...(reviews.length ? reviews.flatMap((h): Block[] => [{ heading: dyn(REVIEW[h.kind]!) }, { facts: [[t('mailing.person'), person(h.by, h.byId, h.at, 'activity')], [t('audit.when'), time(h.at)], [t('review.note'), h.note || '—']] }]) : [{ text: t('dossier.noReview') }])] },
        { title: `7. ${t('ui.history')}`, blocks: [{ text: t('dossier.historyText', { n: events.length, views: linked.length - events.length }) }, { table: { head: [t('audit.when'), t('audit.entity'), t('ui.action'), t('audit.who'), t('audit.result')], widths: [18, 14, 30, 26, 12], rows: events.map((e) => [time(e.timestampUtc), e.entityType === 'dpia' ? `DPIA ${e.entityId}` : t('dossier.activity'), dyn(`audit.action.${e.action}`), e.actorUserId ? `${names.get(e.actorUserId) ?? t('dossier.person', { id: e.actorUserId })}${e.actorRoles.length ? ` (${e.actorRoles.join(', ')})` : ''}` : dyn(`audit.actor.${e.actorType}`), dyn(`audit.result.${e.result}`)]) } }] },
        { title: `8. ${t('dossier.part.integrity')}`, blocks: integrity },
      ].map((p) => ({ title: p.title, blocks: (p.blocks as Block[]).map(mask) })),
    });
  }
  private label(t: (k: MessageKey) => string, cfg: FormConfig, m: FieldModule, k: string): string { const key = `field.${m}.${k}`; return cfg.fields[k]?.label || (isMessageKey(key) ? t(key) : k); }
  /** Todos os campos, por etapa, inclusive os que o administrador ocultou e ainda têm valor. */
  private fields(t: (k: MessageKey) => string, cfg: FormConfig & { steps: string[] | null }, m: 'inventory' | 'dpia', value: (k: string) => string, custom: Custom, extra: (step: number) => Block[]): Block[] {
    return Array.from({ length: m === 'dpia' ? 7 : 5 }, (_, i): Block[] => [{ heading: cfg.steps?.[i] ?? t(`step.${m}.${i}` as MessageKey) }, { facts: [
      ...FIELDS[m].filter((f) => f.step === i && !f.text).map((f): [string, string] => [this.label(t, cfg, m, f.key), value(f.key)]), ...cfg.custom.filter((c) => c.step === i && (c.active || custom.some((r) => r.fieldId === c.id))).map((c): [string, string] => [c.name, custom.filter((r) => r.fieldId === c.id).map((r) => r.item?.name ?? r.text ?? '').join(', ')])] }, ...extra(i)]).flat();
  }
  private transfers(t: (k: MessageKey) => string, cfg: FormConfig, rows: Activity['transfers'] | Dpia['transfers']): Block[] {
    return rows.length ? [{ heading: t('field.dpia.transfers') }, { facts: rows.map((r): [string, string] => [r.country, [this.label(t, cfg, 'inventory', `mechanism.${r.mechanism}`), r.explanation, r.contractRef && `${this.label(t, cfg, 'inventory', 'transferContract')}: ${r.contractRef}`].filter(Boolean).join('\n')]) }] : [];
  }
  private activity(t: (k: MessageKey) => string, cfg: FormConfig & { steps: string[] | null }, a: Activity, yn: (v: boolean | null) => string): Block[] {
    const value = (k: string): string => k === 'description' ? a.description : k === 'personalData' && a.noPersonalData ? t('inventory.noData') : k === 'role' ? (a.role ? t(`role.${a.role}` as MessageKey) : '') : k === 'essential' || k === 'disposal' || k === 'encryption' ? yn(a[k]) : k === 'dpiaNeed' ? t(`dpiaNeed.${a.dpiaNeed}` as MessageKey) : (a.options[k as keyof Activity['options']] ?? []).map((i) => i.name).join(', ');
    return [{ facts: [[this.label(t, cfg, 'inventory', 'name'), a.name], [this.label(t, cfg, 'inventory', 'description'), a.description]] }, ...this.fields(t, cfg, 'inventory', value, a.custom, (i) => (i === 2 ? this.transfers(t, cfg, a.transfers) : []))];
  }
  private values(t: (k: MessageKey) => string, d: Dpia, day: (d: string) => string, yn: (v: boolean | null) => string) {
    return (k: string): string => (k === 'processName' || k === 'activityName' || k === 'justification' ? d[k] : k === 'startDate' ? (d.startDate ? day(d.startDate) : '') : k === 'role' ? (d.role ? t(`role.${d.role}` as MessageKey) : '') : k === 'internationalTransfer' || k === 'allDataNecessary' ? yn(d[k]) : k === 'inherentRisk' ? (d.inherent?.name ?? '') : k === 'residualRisk' ? (d.residual?.name ?? '') : ((d.options as Record<string, { name: string }[]>)[k] ?? []).map((o) => o.name).join(', '));
  }
  private dpia(t: (k: MessageKey) => string, cfg: FormConfig & { steps: string[] | null }, inv: FormConfig, d: Dpia, day: (d: string) => string, yn: (v: boolean | null) => string): Block[] {
    return this.fields(t, cfg, 'dpia', this.values(t, d, day, yn), d.custom, (i) => (i === 3 ? this.transfers(t, inv, d.transfers) : []));
  }
  /** O que mudou de uma versão para a seguinte, campo a campo. */
  private changes(t: (k: MessageKey) => string, cfg: FormConfig, before: Dpia, after: Dpia, day: (d: string) => string, yn: (v: boolean | null) => string): string {
    const a = this.values(t, before, day, yn), b = this.values(t, after, day, yn), keys = [...new Set([...FIELDS.dpia.map((f) => f.key), ...DPIA_OPTION_FIELDS])];
    const out = keys.filter((k) => a(k) !== b(k)).map((k) => `${this.label(t, cfg, 'dpia', k)}: ${a(k) || '—'} > ${b(k) || '—'}`);
    const text = (r: Dpia['transfers']) => r.map((x) => [x.country, this.label(t, cfg, 'inventory', `mechanism.${x.mechanism}`), x.contractRef].filter(Boolean).join(', ')).join('; '); if (text(before.transfers) !== text(after.transfers)) out.push(`${t('field.dpia.transfers')}: ${text(before.transfers) || '—'} > ${text(after.transfers) || '—'}`);
    return out.join('\n') || t('dossier.noChange');
  }
}
