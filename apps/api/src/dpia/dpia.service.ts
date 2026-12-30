import { Inject, Injectable } from '@nestjs/common';
import {
  ACCEPTANCE_WARNING_DAYS, addDays, addMonths, daysBetween, DEFAULT_MATRIX, DPIA_DONE, DPIA_LOCKED, type DpiaStatus, OPINION_MIN, type riskAcceptance, type riskAnalysis, DPIA_OPTION_FIELDS, DPIA_LISTED_FIELDS, DPIA_SINGLE_FIELDS, DRAFT_STALLED_DAYS, type DpiaInput, dpiaMissing, type dpiaLink, type DpiaOptionField, type dpiaQuery, fold, fromDay, isPosition, levelOf, listOfField, type Parameters, type Position,
  residualAllowed, type RiskMatrix, today, toDay,
} from '@csd/shared';
import type { z } from 'zod';
import { OptionsService } from '../admin/options.service.js';
import { inScope } from '../auth/access.js';
import { SessionService } from '../auth/session.service.js';
import { diff, type AuditInput } from '../core/audit.js';
import { actor } from '../core/context.js';
import { Db, mustChange, type Prisma, type Tx } from '../core/db.js';
import { AppError, invalid, notFound, refuse } from '../core/errors.js';
import { Params } from '../core/params.js';
import { people, upper } from '../inventory/inventory.service.js';
import { InventoryReader } from '../inventory/reader.js';
import { DpiaLink, dpiaIn, readTransfers, shownStatus, transfersOf } from './link.js';

const place = { select: { id: true, name: true, dpiaNeed: true, process: { select: { name: true, departmentId: true, department: { select: { name: true } } } } } } as const;
const include = { activity: place, options: { orderBy: { position: 'asc' }, include: { item: true } }, decisions: { orderBy: { id: 'asc' }, include: { matrix: true } } } satisfies Prisma.DpiaInclude;
type Row = Prisma.DpiaGetPayload<{ include: typeof include }>;
/** Departamento que manda na visibilidade: o da atividade ligada ou, sem vínculo, o gravado no DPIA. */
const owner = (d: { departmentId: number | null; activity: { process: { departmentId: number } } | null }): number | null => d.activity?.process.departmentId ?? d.departmentId;
const position = (p: number | null, i: number | null): Position | null => (p === null || i === null ? null : { p, i });
export async function currentMatrix(tx: Tx): Promise<{ id: number | null; matrix: RiskMatrix }> {
  const m = await tx.riskMatrixVersion.findFirst({ orderBy: { id: 'desc' } });
  return m ? { id: m.id, matrix: m.matrix as unknown as RiskMatrix } : { id: null, matrix: DEFAULT_MATRIX };
}
type Rated = Pick<Row, 'status' | 'inherentP' | 'inherentI' | 'residualP' | 'residualI'> & { decisions: (Pick<Row['decisions'][number], 'decision' | 'inherentLevel' | 'residualLevel'> & { matrix: { matrix: Prisma.JsonValue } | null | undefined })[] };
/** A decisão do Encarregado vale enquanto o DPIA não é devolvido. */
const approval = <T extends Rated>(d: T) => (['APPROVED', 'RISK_ANALYSIS', 'RISK_ACCEPTANCE', 'ACCEPTED'].includes(d.status) ? d.decisions.findLast((x) => x.decision === 'APPROVED' || x.decision === 'ADJUSTED') : undefined);

type Steps = { submittedBy: number | null; decisions: { decision: string; actorId: number | null; reassessOn: Date | null }[] };
/** Quem já participou deste envio: quem enviou, o Encarregado e GRC. Cada etapa pede outra pessoa. */
const involved = (d: Steps): (number | null)[] => {
  const now = d.decisions.slice(d.decisions.findLastIndex((x) => x.decision === 'SUBMITTED') + 1);
  return [d.submittedBy, ...now.filter((x) => ['APPROVED', 'ADJUSTED', 'RISK_FAVORABLE'].includes(x.decision)).map((x) => x.actorId)];
};
const accepted = (d: Steps & { status: string }) => (d.status === 'ACCEPTED' ? d.decisions.findLast((x) => x.decision === 'RISK_ACCEPTED') : undefined);
/** Data de reavaliação do aceite, dias que faltam e situação exibida. */
const reassess = (d: Steps & { status: string }) => {
  const at = accepted(d)?.reassessOn, on = at ? toDay(at) : null;
  return { reassessOn: on, reassessDays: on ? daysBetween(today(), on) : null, status: shownStatus(d.status, at) };
};

/** O substituto só decide na ausência registrada do Encarregado. */
export const substituteOff = (o: Parameters['officer'], userId: number | null): boolean => {
  const now = today();
  return o.substituteUserId !== null && o.substituteUserId === userId && !(o.absenceStart && o.absenceStart <= now && (!o.absenceEnd || o.absenceEnd >= now));
};

@Injectable()
export class DpiaService {
  constructor(@Inject(Db) private readonly db: Db, @Inject(OptionsService) private readonly options: OptionsService, @Inject(Params) private readonly params: Params, @Inject(InventoryReader) private readonly reader: InventoryReader, @Inject(DpiaLink) private readonly links: DpiaLink, @Inject(SessionService) private readonly sessions: SessionService) {}

  private where(): Prisma.DpiaWhereInput { return dpiaIn(actor().access.view.dpia); }

  /** Aprovado usa nível, nome e matriz gravados na aprovação. Os demais, a matriz atual. */
  private view(d: Rated, m: RiskMatrix) {
    const a = approval(d), matrix = (a?.matrix?.matrix as unknown as RiskMatrix | undefined) ?? m;
    const badge = (at: Position | null, saved?: number | null) => {
      if (!at) return null;
      const level = saved ?? levelOf(matrix, at);
      return { ...at, level, name: matrix.levels[level - 1]?.name ?? '', color: matrix.levels[level - 1]?.color ?? '#FFFFFF' };
    };
    return { inherent: badge(position(d.inherentP, d.inherentI), a?.inherentLevel), residual: badge(position(d.residualP, d.residualI), a?.residualLevel), matrix };
  }
  private async summaries(where: Prisma.DpiaWhereInput) {
    const tx = this.db.client, { matrix } = await currentMatrix(tx), p = await this.params.get('deadlines'), now = today(), { access, userId } = actor(), off = substituteOff(await this.params.get('officer'), userId), { acceptanceLevel } = await this.params.get('risk');
    // A lista não precisa dos textos nem de todos os itens. Cada matriz é lida uma vez, não uma por decisão.
    const found = await tx.dpia.findMany({ where: { AND: [this.where(), { current: true }, where] }, select: {
      id: true, seriesId: true, revision: true, processName: true, activityName: true, startDate: true, departmentId: true, inherentP: true, inherentI: true, residualP: true, residualI: true, status: true, submittedBy: true, activityId: true, updatedAt: true, activity: { select: { process: { select: { departmentId: true } } } },
      options: { where: { field: 'sensitiveData' }, select: { field: true } }, decisions: { where: { decision: { in: ['SUBMITTED', 'APPROVED', 'ADJUSTED', 'RISK_FAVORABLE', 'RISK_ACCEPTED'] } }, orderBy: { id: 'asc' }, select: { decision: true, actorId: true, createdAt: true, reassessOn: true, inherentLevel: true, residualLevel: true, matrixId: true } },
    } });
    const matrices = new Map((await tx.riskMatrixVersion.findMany({ where: { id: { in: [...new Set(found.flatMap((d) => d.decisions.flatMap((x) => x.matrixId ?? [])))] } } })).map((x) => [x.id, x]));
    const rows = found.map((d) => ({ ...d, decisions: d.decisions.map((x) => ({ ...x, matrix: x.matrixId ? matrices.get(x.matrixId) : null })) }));
    const last = new Map((await tx.dpia.groupBy({ by: ['seriesId'], where: { seriesId: { in: rows.map((r) => r.seriesId) }, approvedAt: { not: null } }, _max: { approvedAt: true } })).map((x) => [x.seriesId, x._max.approvedAt]));
    return rows.map((d) => {
      const v = this.view(d, matrix), at = last.get(d.seriesId), assessedAt = at ? today(at) : null, idle = d.status === 'DRAFT' ? daysBetween(today(d.updatedAt), now) : 0;
      const badge = (b: typeof v.inherent) => b && { level: b.level, name: b.name, color: b.color };
      return {
        id: d.id, processName: d.processName, activityName: d.activityName, sensitive: d.options.length > 0, startDate: d.startDate ? toDay(d.startDate) : null,
        inherent: badge(v.inherent), residual: badge(v.residual), linked: d.activityId !== null, stalledDays: idle >= DRAFT_STALLED_DAYS ? idle : null,
        ...reassess(d), withoutAcceptance: d.status === 'APPROVED' && (v.residual?.level ?? 0) >= acceptanceLevel, acceptedBy: accepted(d)?.actorId ?? null,
        revision: d.revision, since: d.decisions.at(-1)?.createdAt ?? d.updatedAt, assessedAt, expired: !!assessedAt && daysBetween(now, addDays(assessedAt, p.dpiaValidityDays)) < 0,
        can: { edit: !DPIA_LOCKED.includes(d.status) && inScope(access.edit.dpia, owner(d)), ...this.riskSteps(d), decide: d.status === 'PENDING' && access.caps.approveDpia && d.submittedBy !== userId && !off },
      };
    });
  }
  /** O que a pessoa pode fazer na análise e no aceite. Aceitar vale só para o próprio departamento, qualquer que seja o alcance do perfil. */
  private riskSteps(d: Steps & { status: string; departmentId: number | null; activity: { process: { departmentId: number } } | null }) {
    const { access, userId } = actor(), other = userId !== null && !involved(d).includes(userId), dep = owner(d);
    return { analyze: d.status === 'RISK_ANALYSIS' && access.caps.analyzeRisk && other, accept: d.status === 'RISK_ACCEPTANCE' && access.caps.acceptRisk && other && dep !== null && access.departmentIds.includes(dep) };
  }
  /** DPIAs parados: ninguém do departamento pode aceitar o risco, ou só quem já participou de outra etapa. */
  async withoutAcceptor(id?: number): Promise<{ id: number; department: string }[]> {
    const waiting = await this.db.client.dpia.findMany({ where: { ...(id ? { id } : {}), current: true, status: 'RISK_ACCEPTANCE' }, include: { decisions: { orderBy: { id: 'asc' } }, activity: place, department: { select: { name: true } } } });
    if (!waiting.length) return [];
    const people = (await this.sessions.everyone()).filter((p) => p.access.caps.acceptRisk);
    return waiting.filter((d) => { const dep = owner(d), out = involved(d); return dep === null || !people.some((p) => p.access.departmentIds.includes(dep) && inScope(p.access.view.dpia, dep) && !out.includes(p.id)); }).map((d) => ({ id: d.id, department: d.activity?.process.department.name ?? d.department?.name ?? '—' }));
  }
  /** DPIAs nas etapas de risco ou com risco aceito, para os avisos. */
  inRisk() { return this.summaries({ status: { in: ['RISK_ANALYSIS', 'RISK_ACCEPTANCE', 'ACCEPTED'] } }); }
  /** DPIAs que esperam decisão e aceites em vigor, para os avisos por e-mail. */
  staged() { return this.summaries({ status: { in: ['PENDING', 'RISK_ANALYSIS', 'RISK_ACCEPTANCE'] } }); }
  accepted() { return this.summaries({ status: 'ACCEPTED' }); }
  async list(q: z.output<typeof dpiaQuery>) {
    // Cancelado só aparece quando é pedido.
    const all = await this.summaries({ status: q.status === 'CANCELED' ? 'CANCELED' : { not: 'CANCELED' } }), k = fold(q.q);
    const hit = all.filter((d) => (!k || fold(d.activityName).includes(k) || fold(d.processName).includes(k)) && (!q.process || d.processName === q.process) && (!q.inherent || d.inherent?.level === q.inherent)
      && (!q.residual || d.residual?.level === q.residual) && (!q.highResidual || (d.residual?.level ?? 0) >= 4) && (!q.status || (q.status === 'NO_ACCEPTANCE' ? d.withoutAcceptance : q.status === 'ACCEPTANCE_DUE' ? d.reassessDays !== null && d.reassessDays <= ACCEPTANCE_WARNING_DAYS : d.status === q.status)) && (!q.nature || d.sensitive === (q.nature === 'sensitive')));
    const key: Record<typeof q.sort, (d: (typeof all)[number]) => string | number> = {
      // Rascunho ainda sem data de início fica no topo da ordem inicial, à vista de quem precisa preencher.
      startDate: (d) => d.startDate ?? '9999', name: (d) => `${d.processName} ${d.activityName}`, nature: (d) => Number(d.sensitive), inherent: (d) => d.inherent?.level ?? 0, residual: (d) => d.residual?.level ?? 0, status: (d) => d.status, assessedAt: (d) => d.assessedAt ?? '',
    };
    const f = key[q.sort], sign = q.dir === 'asc' ? 1 : -1;
    hit.sort((a, b) => { const x = f(a), y = f(b); return (typeof x === 'number' ? x - (y as number) : x.localeCompare(String(y), 'pt-BR')) * sign || b.id - a.id; });
    return {
      total: hit.length, items: hit.slice((q.page - 1) * q.size, q.page * q.size),
      levels: [1, 2, 3, 4, 5].map((n) => all.filter((d) => d.residual?.level === n).length), pending: all.filter((d) => d.status === 'PENDING').length,
      processes: [...new Set(all.map((d) => d.processName))].sort((a, b) => a.localeCompare(b, 'pt-BR')), matrix: (await currentMatrix(this.db.client)).matrix,
    };
  }
  async stats() { const l = await this.summaries({ status: { notIn: ['DRAFT', 'CANCELED'] } }); return { high: l.filter((d) => (d.residual?.level ?? 0) >= 4).length, pending: l.filter((d) => d.status === 'PENDING').length, analysis: l.filter((d) => d.status === 'RISK_ANALYSIS').length, acceptance: l.filter((d) => d.status === 'RISK_ACCEPTANCE').length, acceptanceDue: l.filter((d) => d.reassessDays !== null && d.reassessDays <= ACCEPTANCE_WARNING_DAYS).length }; }

  private async find(id: number, tx: Tx = this.db.client): Promise<Row> {
    const d = await tx.dpia.findFirst({ where: { AND: [{ id }, this.where()] }, include });
    if (!d) throw notFound();
    return d;
  }
  private audit(d: Row): Record<string, unknown> {
    return {
      processName: d.processName, activityName: d.activityName, startDate: d.startDate ? toDay(d.startDate) : null, role: d.role, internationalTransfer: d.internationalTransfer, allDataNecessary: d.allDataNecessary,
      inherent: d.inherentP ? `${d.inherentP}x${d.inherentI}` : null, residual: d.residualP ? `${d.residualP}x${d.residualI}` : null, justification: d.justification, status: d.status,
      ...Object.fromEntries(DPIA_OPTION_FIELDS.map((f) => [f, d.options.filter((o) => o.field === f).map((o) => o.item.name)])), transfers: readTransfers(d.transfers).map((x) => `${x.country}: ${x.mechanism}`),
    };
  }
  async detail(id: number) {
    const d = await this.find(id), tx = this.db.client, { access, userId } = actor(), { matrix } = await currentMatrix(tx), v = this.view(d, matrix);
    const series = await tx.dpia.findMany({ where: { AND: [{ seriesId: d.seriesId }, this.where()] }, orderBy: { revision: 'asc' }, include: { decisions: { orderBy: { id: 'asc' }, include: { matrix: true } } } });
    const names = await people(tx, series.flatMap((s) => s.decisions.map((x) => x.actorId))), custom = await this.options.customOf('dpia', [id]);
    const levelName = (x: (typeof series)[number]['decisions'][number], n: number | null) => (n ? (((x.matrix?.matrix as unknown as RiskMatrix | undefined) ?? matrix).levels[n - 1]?.name ?? null) : null);
    const edit = d.current && inScope(access.edit.dpia, owner(d)), [activity] = d.activityId && d.current ? await this.reader.load('all', { id: d.activityId }) : [];
    const { acceptanceLevel } = await this.params.get('risk'), steps = d.current ? this.riskSteps(d) : { analyze: false, accept: false }, turn = d.current && ((d.status === 'RISK_ANALYSIS' && access.caps.analyzeRisk) || (d.status === 'RISK_ACCEPTANCE' && access.caps.acceptRisk));
    const waiting = d.status === 'PENDING' && access.caps.approveDpia, off = waiting && substituteOff(await this.params.get('officer'), userId);
    return {
      id: d.id, version: d.version, revision: d.revision, current: d.current, ...reassess(d), processName: d.processName, activityName: d.activityName, startDate: d.startDate ? toDay(d.startDate) : '', role: d.role,
      internationalTransfer: d.internationalTransfer, allDataNecessary: d.allDataNecessary, justification: d.justification, inherent: v.inherent, residual: v.residual, matrix: v.matrix,
      options: Object.fromEntries(DPIA_OPTION_FIELDS.map((f) => [f, d.options.filter((o) => o.field === f).map((o) => ({ id: o.itemId, name: o.item.name, marker: o.item.marker, status: o.item.status }))])),
      custom: custom.get(id) ?? [], transfers: readTransfers(d.transfers),
      acceptance: { level: acceptanceLevel, limit: steps.accept ? await this.limit(v.residual!.level) : null, missing: d.status === 'RISK_ACCEPTANCE' && d.current && (await this.withoutAcceptor(id)).length > 0, without: d.status === 'APPROVED' && (v.residual?.level ?? 0) >= acceptanceLevel },
      activity: d.activity && { id: d.activity.id, name: d.activity.name, processName: d.activity.process.name, departmentName: d.activity.process.department.name, need: d.activity.dpiaNeed, open: inScope(access.view.inventory, d.activity.process.departmentId) },
      changed: activity && d.status !== 'CANCELED' ? (await this.links.changes(tx, d, activity)).fields : [],
      history: series.flatMap((s) => s.decisions.map((x) => ({ revision: s.revision, kind: x.decision, opinion: x.opinion, conditions: x.conditions, reassessOn: x.reassessOn ? toDay(x.reassessOn) : null, bySubstitute: x.bySubstitute, level: levelName(x, x.residualLevel), previous: levelName(x, x.previousLevel), at: x.createdAt, byId: x.actorId, by: x.actorId ? (names.get(x.actorId) ?? null) : null }))),
      revisions: series.map((s) => ({ id: s.id, revision: s.revision, status: s.status as DpiaStatus })),
      can: { ...steps, dossier: access.caps.export && !!d.activity && inScope(access.view.inventory, d.activity.process.departmentId), sameStep: turn && involved(d).includes(userId), otherDepartment: turn && d.status === 'RISK_ACCEPTANCE' && !involved(d).includes(userId) && !steps.accept, edit: edit && !DPIA_LOCKED.includes(d.status), refresh: edit && d.status === 'DRAFT', link: edit && d.activityId === null, decide: waiting && !off && d.submittedBy !== userId, selfSubmitted: waiting && d.submittedBy === userId, substituteOff: off && d.submittedBy !== userId },
    };
  }

  /**
   * As regras das sete etapas valem aqui, não só na tela. O rascunho pode ficar incompleto, mas não aceita valor inválido.
   * `reassess`: o conteúdo vira uma nova versão, e a aprovada continua como estava.
   */
  private async write(tx: Tx, log: (e: AuditInput) => void, d: DpiaInput, old: Row, reassess = false): Promise<number> {
    const { userId } = actor(), cfg = await this.options.formConfig('dpia', tx);
    // O nome do DPIA ligado é sempre o da atividade.
    const input: DpiaInput = { ...d, processName: old.activity?.process.name ?? upper(d.processName), activityName: old.activity?.name ?? upper(d.activityName) };
    const missing = dpiaMissing(input, cfg, today()).filter((m) => !d.draft || m.code === 'INVALID');
    if (missing.length) throw invalid(missing.map((m) => ({ field: m.field, code: m.code })));
    const rows: { field: DpiaOptionField; itemId: number; position: number }[] = [], ids = {} as Record<DpiaOptionField, number[]>;
    for (const f of DPIA_OPTION_FIELDS) {
      if (DPIA_SINGLE_FIELDS.includes(f) && input.options[f].length > 1) throw invalid([{ field: f, code: 'INVALID' }]);
      ids[f] = await this.options.resolve(tx, log, listOfField('dpia', f)!, f, input.options[f], old.options.filter((o) => o.field === f).map((o) => o.itemId), !DPIA_LISTED_FIELDS.includes(f));
      rows.push(...ids[f].map((itemId, position) => ({ field: f, itemId, position })));
    }
    if (ids.sharing.length > 1 && (await tx.optionItem.count({ where: { id: { in: ids.sharing }, marker: 'noSharing' } }))) throw invalid([{ field: 'sharing', code: 'EXCLUSIVE' }]);
    if (ids.controls.some((c) => ids.plannedControls.includes(c))) throw invalid([{ field: 'plannedControls', code: 'INVALID' }]);
    if (ids.legalBasis.length) {
      // Com dado sensível valem só as bases do art. 11. Sem ele, só as do art. 7º.
      const list = await tx.optionItem.findMany({ where: { id: { in: ids.legalBasis } } });
      if (list.some((b) => !(ids.sensitiveData.length ? b.appliesSensitive : b.appliesCommon))) throw invalid([{ field: 'legalBasis', code: 'BASIS_NOT_APPLICABLE' }]);
    }
    const { inherent, residual } = input, [origin] = old.activityId ? await this.reader.load('all', { id: old.activityId }, tx) : [];
    if (residual && !residualAllowed(inherent, ids.controls.length, residual)) throw invalid([{ field: 'residualRisk', code: 'INVALID' }]);
    const data = {
      processName: input.processName, activityName: input.activityName, startDate: input.startDate ? fromDay(input.startDate) : null, role: input.role, internationalTransfer: input.internationalTransfer, allDataNecessary: input.allDataNecessary,
      inherentP: inherent?.p ?? null, inherentI: inherent?.i ?? null, residualP: residual?.p ?? null, residualI: residual?.i ?? null, justification: input.justification,
      // Não se edita no DPIA: cada gravação traz o que a atividade informa agora.
      ...(origin ? { transfers: transfersOf(origin) } : {}), ...(d.draft ? {} : { status: 'PENDING', submittedBy: userId, submittedAt: new Date() }),
    };
    if (d.version === undefined) throw invalid([{ field: 'version', code: 'REQUIRED' }]);
    let id = old.id;
    if (reassess) {
      mustChange(await tx.dpia.updateMany({ where: { id, version: d.version, status: old.status, current: true }, data: { current: false, version: { increment: 1 } } }));
      id = (await tx.dpia.create({ data: { ...data, seriesId: old.seriesId, revision: old.revision + 1, activityId: old.activityId, source: old.source, departmentId: old.departmentId, createdBy: userId } })).id;
    } else {
      mustChange(await tx.dpia.updateMany({ where: { id, version: d.version, status: old.status, current: true }, data: { ...data, version: { increment: 1 } } }));
      await tx.dpiaOption.deleteMany({ where: { dpiaId: id } });
    }
    await tx.dpiaOption.createMany({ data: rows.map((r) => ({ ...r, dpiaId: id })) });
    await this.options.saveCustom(tx, 'dpia', 'dpia', id, input.custom, cfg);
    if (!d.draft) await tx.dpiaDecision.create({ data: { dpiaId: id, decision: 'SUBMITTED', actorId: userId, residualP: residual!.p, residualI: residual!.i, residualLevel: levelOf((await currentMatrix(tx)).matrix, residual!) } });
    const after = await tx.dpia.findUniqueOrThrow({ where: { id }, include });
    log({ module: 'dpia', action: reassess ? 'dpia_reassessed' : old.status === 'DRAFT' && !d.draft ? 'dpia_submitted' : 'dpia_updated', entityType: 'dpia', entityId: id, ...diff(this.audit(old), this.audit(after)) });
    return id;
  }
  /** Atividades ao alcance da pessoa, com a situação do DPIA de cada uma. */
  async activities() {
    const s = actor().access.edit.dpia;
    const rows = await this.db.client.activity.findMany({ where: s === 'all' ? {} : { process: { departmentId: { in: s } } }, orderBy: [{ name: 'asc' }, { id: 'asc' }], select: { ...place.select, dpias: { where: { current: true, status: { not: 'CANCELED' } }, select: { status: true } } } });
    return rows.map((a) => ({ id: a.id, name: a.name, processName: a.process.name, departmentName: a.process.department.name, need: a.dpiaNeed, dpia: a.dpias[0]?.status ?? null }));
  }
  /** Todo DPIA novo nasce de uma atividade, como rascunho, com os dados dela. */
  async create(activityId: number, key?: string): Promise<{ id: number }> {
    const { access, userId } = actor();
    return this.db.once(key, userId, async (tx, log) => {
      const a = await this.links.activity(tx, access.edit.dpia, activityId);
      if (!a) throw invalid([{ field: 'activityId', code: 'INVALID' }]);
      if (a.dpiaNeed === 'NOT_REQUIRED') throw refuse('ACTIVITY_NOT_REQUIRED');
      if (await this.links.live(tx, a.id)) throw refuse('ACTIVITY_HAS_DPIA');
      return { id: await this.links.create(tx, log, a) };
    });
  }
  /** Traz para o rascunho só o que mudou na atividade. O que a pessoa preencheu à parte continua. */
  async refresh(id: number, version: number): Promise<{ id: number }> {
    return this.db.tx(async (tx, log) => {
      const cur = await this.find(id, tx);
      if (!inScope(actor().access.edit.dpia, owner(cur)) || !cur.current) throw notFound();
      if (cur.status !== 'DRAFT' || !cur.activityId) throw refuse('DPIA_NOT_DRAFT');
      const from = (await this.links.activity(tx, 'all', cur.activityId))!, { now, fields } = await this.links.changes(tx, cur, from), kept = new Map(DPIA_OPTION_FIELDS.map((f) => [f as string, cur.options.filter((o) => o.field === f).map((o) => o.itemId)]));
      for (const f of fields) if (f in now.options) kept.set(f, now.options[f as keyof typeof now.options]);
      // O que dependia do valor antigo deixa de valer: base incompatível, controle planejado já implementado e risco residual.
      const controls = kept.get('controls')!, sensitive = kept.get('sensitiveData')!.length > 0, bases = await tx.optionItem.findMany({ where: { id: { in: kept.get('legalBasis')! } } });
      kept.set('legalBasis', kept.get('legalBasis')!.filter((x) => bases.some((b) => b.id === x && (sensitive ? b.appliesSensitive : b.appliesCommon))));
      kept.set('plannedControls', kept.get('plannedControls')!.filter((x) => !controls.includes(x)));
      const residual = position(cur.residualP, cur.residualI), clear = residual && !residualAllowed(position(cur.inherentP, cur.inherentI), controls.length, residual);
      mustChange(await tx.dpia.updateMany({ where: { id, version, status: 'DRAFT', current: true }, data: {
        ...Object.fromEntries(fields.filter((f) => f !== 'transfers' && !(f in now.options)).map((f) => [f, now[f as 'role']])), ...(clear ? { residualP: null, residualI: null } : {}), source: JSON.stringify(now), transfers: transfersOf(from), version: { increment: 1 },
      } }));
      await tx.dpiaOption.deleteMany({ where: { dpiaId: id } });
      await tx.dpiaOption.createMany({ data: [...kept].flatMap(([field, ids]) => ids.map((itemId, position) => ({ dpiaId: id, field, itemId, position }))) });
      log({ module: 'dpia', action: 'dpia_refreshed', entityType: 'dpia', entityId: id, ...diff(this.audit(cur), this.audit(await tx.dpia.findUniqueOrThrow({ where: { id }, include }))) });
      return { id };
    });
  }
  /** Liga à atividade um DPIA anterior ao vínculo. Vale para todas as versões dele, e o conteúdo não muda. */
  async link(id: number, d: z.output<typeof dpiaLink>): Promise<{ id: number }> {
    const { access, userId } = actor();
    return this.db.tx(async (tx, log) => {
      const cur = await this.find(id, tx);
      if (!inScope(access.edit.dpia, owner(cur)) || !cur.current) throw notFound();
      if (cur.activityId) throw refuse('DPIA_LINKED');
      const a = await this.links.activity(tx, access.edit.dpia, d.activityId);
      if (!a) throw invalid([{ field: 'activityId', code: 'INVALID' }]);
      const open = await this.links.live(tx, a.id);
      if (open && (open.status !== 'DRAFT' || !d.replaceDraft)) throw refuse('ACTIVITY_HAS_DPIA');
      if (open) await this.links.cancel(tx, log, open, 'REPLACED', '');
      mustChange(await tx.dpia.updateMany({ where: { id, version: d.version, activityId: null, current: true }, data: { activityId: a.id, departmentId: null, version: { increment: 1 } } }));
      await tx.dpia.updateMany({ where: { seriesId: cur.seriesId, activityId: null }, data: { activityId: a.id, departmentId: null } });
      await tx.dpiaDecision.create({ data: { dpiaId: id, decision: 'LINKED', actorId: userId } });
      log({ module: 'dpia', action: 'dpia_linked', entityType: 'dpia', entityId: id, before: { activityId: null, departmentId: cur.departmentId }, after: { activityId: a.id, activityName: a.name, departmentId: a.departmentId }, severity: 4 });
      return { id };
    });
  }
  /** Rascunho e devolvido: altera a mesma versão. Aprovado: cria nova versão e preserva a anterior. */
  async update(id: number, d: DpiaInput): Promise<{ id: number }> {
    return this.db.tx(async (tx, log) => {
      const cur = await this.find(id, tx);
      if (!inScope(actor().access.edit.dpia, owner(cur)) || !cur.current) throw notFound();
      if (cur.status === 'CANCELED') throw refuse('DPIA_CANCELED');
      if (DPIA_LOCKED.includes(cur.status)) throw refuse('DPIA_PENDING');
      if (d.draft && cur.status !== 'DRAFT') throw refuse('DPIA_NOT_DRAFT');
      return { id: await this.write(tx, log, d, cur, DPIA_DONE.includes(cur.status)) };
    });
  }

  async decide(id: number, d: { action: 'approve' | 'return'; position?: Position | undefined; opinion: string; version: number }, recentAuth: (minutes: number) => boolean): Promise<{ id: number }> {
    const { userId } = actor(), cur = await this.find(id), officer = await this.params.get('officer');
    const deny = async (reason: string, code: string): Promise<never> => {
      await this.db.log({ module: 'dpia', action: 'dpia_decided', entityType: 'dpia', entityId: id, result: 'denied', reason, severity: 6 });
      throw refuse(code);
    };
    if (cur.status !== 'PENDING' || !cur.current) throw new AppError('CONFLICT', 409);
    if (cur.submittedBy === userId) return deny('self_approval', 'SELF_APPROVAL');
    const bySubstitute = officer.substituteUserId !== null && officer.substituteUserId === userId;
    if (substituteOff(officer, userId)) return deny('officer_present', 'SUBSTITUTE_NOT_ACTIVE');
    const inherent = position(cur.inherentP, cur.inherentI)!, proposed = position(cur.residualP, cur.residualI)!, pos = d.position ?? proposed;
    const approve = d.action === 'approve', adjusted = approve && (pos.p !== proposed.p || pos.i !== proposed.i);
    if (approve && (!isPosition(pos) || !residualAllowed(inherent, cur.options.filter((o) => o.field === 'controls').length, pos))) throw invalid([{ field: 'residualRisk', code: 'INVALID' }]);
    if ((!approve || adjusted) && !d.opinion) throw invalid([{ field: 'opinion', code: 'REQUIRED' }]);
    const reauthMinutes = (await this.params.get('security')).reauthMinutes;
    return this.db.tx(async (tx, log) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(746102)`;
      const current = await currentMatrix(tx), matrix = current.matrix;
      let matrixId = current.id;
      const level = levelOf(matrix, pos), before = levelOf(matrix, proposed);
      // Residual a partir do nível configurado: a decisão do Encarregado não conclui, e o parecer dele é lido por GRC e por quem aceita.
      const needs = approve && level >= (await this.params.get('risk', tx)).acceptanceLevel, status = !approve ? 'RETURNED' : needs ? 'RISK_ANALYSIS' : 'APPROVED';
      if (needs && d.opinion.length < OPINION_MIN) throw invalid([{ field: 'opinion', code: 'TOO_SHORT' }]);
      if (approve && level >= 4 && !recentAuth(reauthMinutes)) throw new AppError('REAUTH_REQUIRED', 403);
      if (approve && matrixId === null) matrixId = (await tx.riskMatrixVersion.create({ data: { matrix: matrix as unknown as Prisma.InputJsonValue } })).id;
      mustChange(await tx.dpia.updateMany({ where: { id, version: d.version, status: 'PENDING', current: true, OR: [{ submittedBy: null }, { submittedBy: { not: userId } }] },
        data: { status, version: { increment: 1 }, ...(approve ? { residualP: pos.p, residualI: pos.i } : {}), ...(approve && !needs ? { approvedAt: new Date() } : {}) } }));
      const decision = approve ? (adjusted ? 'ADJUSTED' : 'APPROVED') : 'RETURNED';
      await tx.dpiaDecision.create({ data: { dpiaId: id, decision, opinion: d.opinion, actorId: userId, bySubstitute, ...(approve ? { inherentLevel: levelOf(matrix, inherent), residualP: pos.p, residualI: pos.i, residualLevel: level, matrixId, ...(adjusted ? { previousLevel: before } : {}) } : {}) } });
      log({ module: 'dpia', action: approve ? 'dpia_approved' : 'dpia_returned', entityType: 'dpia', entityId: id, actorType: bySubstitute ? 'substitute' : 'user', before: { status: 'PENDING', residual: `${proposed.p}x${proposed.i}` }, after: { status, ...(approve ? { residual: `${pos.p}x${pos.i}`, level, matrixId } : {}) }, severity: approve && level >= 4 ? 6 : 4 });
      return { id };
    });
  }
  /* ---------- Análise de GRC e aceite do risco ---------- */
  /** Última data de reavaliação permitida para o nível residual. */
  private async limit(level: number, tx?: Tx): Promise<string> { const r = await this.params.get('risk', tx); return addMonths(today(), level === 5 ? r.maxMonthsCritical : r.maxMonths); }
  private async denyStep(action: string, id: number, reason: string, code: string): Promise<never> {
    await this.db.log({ module: 'dpia', action, entityType: 'dpia', entityId: id, result: 'denied', reason, severity: 6 });
    throw refuse(code);
  }
  /** Parecer de GRC. Favorável segue para o aceite; desfavorável devolve para ajuste. */
  async analyzeRisk(id: number, d: z.output<typeof riskAnalysis>): Promise<{ id: number }> {
    const { userId } = actor(), cur = await this.find(id), ok = d.action === 'favorable';
    if (cur.status !== 'RISK_ANALYSIS' || !cur.current) throw new AppError('CONFLICT', 409);
    if (involved(cur).includes(userId)) return this.denyStep('dpia_risk_analyzed', id, 'same_person', 'SAME_PERSON');
    if (d.opinion.length < OPINION_MIN) throw invalid([{ field: 'opinion', code: 'TOO_SHORT' }]);
    return this.db.tx(async (tx, log) => {
      const status = ok ? 'RISK_ACCEPTANCE' : 'RETURNED';
      mustChange(await tx.dpia.updateMany({ where: { id, version: d.version, status: 'RISK_ANALYSIS', current: true }, data: { status, version: { increment: 1 } } }));
      await tx.dpiaDecision.create({ data: { dpiaId: id, decision: ok ? 'RISK_FAVORABLE' : 'RISK_UNFAVORABLE', opinion: d.opinion, conditions: ok ? d.conditions : '', actorId: userId } });
      log({ module: 'dpia', action: 'dpia_risk_analyzed', entityType: 'dpia', entityId: id, before: { status: 'RISK_ANALYSIS' }, after: { status, favorable: ok, conditions: ok && !!d.conditions }, severity: 5 });
      return { id };
    });
  }
  /** Aceite ou recusa do risco, em nome do departamento dono do processo. */
  async acceptRisk(id: number, d: z.output<typeof riskAcceptance>): Promise<{ id: number }> {
    const { access, userId } = actor(), cur = await this.find(id), ok = d.action === 'accept', dep = owner(cur), action = ok ? 'dpia_risk_accepted' : 'dpia_risk_refused';
    if (cur.status !== 'RISK_ACCEPTANCE' || !cur.current) throw new AppError('CONFLICT', 409);
    if (dep === null || !access.departmentIds.includes(dep)) return this.denyStep(action, id, 'other_department', 'RISK_OTHER_DEPARTMENT');
    if (involved(cur).includes(userId)) return this.denyStep(action, id, 'same_person', 'SAME_PERSON');
    if (d.opinion.length < OPINION_MIN) throw invalid([{ field: 'opinion', code: 'TOO_SHORT' }]);
    const level = approval(cur)!.residualLevel!;
    if (ok && (d.reassessOn <= today() || d.reassessOn > (await this.limit(level)))) throw invalid([{ field: 'reassessOn', code: d.reassessOn ? 'REASSESS_RANGE' : 'REQUIRED' }]);
    return this.db.tx(async (tx, log) => {
      const status = ok ? 'ACCEPTED' : 'RETURNED';
      mustChange(await tx.dpia.updateMany({ where: { id, version: d.version, status: 'RISK_ACCEPTANCE', current: true }, data: { status, version: { increment: 1 }, ...(ok ? { approvedAt: new Date() } : {}) } }));
      await tx.dpiaDecision.create({ data: { dpiaId: id, decision: ok ? 'RISK_ACCEPTED' : 'RISK_REFUSED', opinion: d.opinion, reassessOn: ok ? fromDay(d.reassessOn) : null, actorId: userId } });
      log({ module: 'dpia', action, entityType: 'dpia', entityId: id, before: { status: 'RISK_ACCEPTANCE' }, after: { status, departmentId: dep, ...(ok ? { level, reassessOn: d.reassessOn } : {}) }, severity: 6 });
      return { id };
    });
  }
}
