import { Inject, Injectable } from '@nestjs/common';
import {
  addDays, daysBetween, DEFAULT_MATRIX, DPIA_OPTION_FIELDS, DPIA_SINGLE_FIELDS, type DpiaInput, dpiaMissing, type DpiaOptionField, type dpiaQuery, fold, fromDay, isPosition, levelOf, listOfField, type Parameters, type Position,
  residualAllowed, type RiskMatrix, today, toDay,
} from '@csd/shared';
import type { z } from 'zod';
import { OptionsService } from '../admin/options.service.js';
import { inScope } from '../auth/access.js';
import { diff, type AuditInput } from '../core/audit.js';
import { actor } from '../core/context.js';
import { Db, mustChange, type Prisma, type Tx } from '../core/db.js';
import { AppError, invalid, notFound, refuse } from '../core/errors.js';
import { Params } from '../core/params.js';
import { people, upper } from '../inventory/inventory.service.js';

const include = { options: { orderBy: { position: 'asc' }, include: { item: true } }, decisions: { orderBy: { id: 'asc' }, include: { matrix: true } } } satisfies Prisma.DpiaInclude;
type Row = Prisma.DpiaGetPayload<{ include: typeof include }>;
export async function currentMatrix(tx: Tx): Promise<{ id: number | null; matrix: RiskMatrix }> {
  const m = await tx.riskMatrixVersion.findFirst({ orderBy: { id: 'desc' } });
  return m ? { id: m.id, matrix: m.matrix as unknown as RiskMatrix } : { id: null, matrix: DEFAULT_MATRIX };
}
type Rated = Pick<Row, 'status' | 'inherentP' | 'inherentI' | 'residualP' | 'residualI'> & { decisions: (Pick<Row['decisions'][number], 'decision' | 'inherentLevel' | 'residualLevel'> & { matrix: { matrix: Prisma.JsonValue } | null | undefined })[] };
const approval = <T extends Rated>(d: T) => (d.status === 'APPROVED' ? d.decisions.findLast((x) => x.decision === 'APPROVED' || x.decision === 'ADJUSTED') : undefined);

/** O substituto só decide na ausência registrada do Encarregado. */
export const substituteOff = (o: Parameters['officer'], userId: number | null): boolean => {
  const now = today();
  return o.substituteUserId !== null && o.substituteUserId === userId && !(o.absenceStart && o.absenceStart <= now && (!o.absenceEnd || o.absenceEnd >= now));
};

@Injectable()
export class DpiaService {
  constructor(@Inject(Db) private readonly db: Db, @Inject(OptionsService) private readonly options: OptionsService, @Inject(Params) private readonly params: Params) {}

  private where(): Prisma.DpiaWhereInput { const s = actor().access.view.dpia; return s === 'all' ? {} : { departmentId: { in: s } }; }

  /** Aprovado usa nível, nome e matriz gravados na aprovação. Os demais, a matriz atual. */
  private view(d: Rated, m: RiskMatrix) {
    const a = approval(d), matrix = (a?.matrix?.matrix as unknown as RiskMatrix | undefined) ?? m;
    const inherent = { p: d.inherentP, i: d.inherentI }, residual = { p: d.residualP, i: d.residualI };
    const badge = (level: number) => ({ level, name: matrix.levels[level - 1]?.name ?? '', color: matrix.levels[level - 1]?.color ?? '#FFFFFF' });
    return { inherent: { ...inherent, ...badge(a?.inherentLevel ?? levelOf(matrix, inherent)) }, residual: { ...residual, ...badge(a?.residualLevel ?? levelOf(matrix, residual)) }, matrix };
  }
  private async summaries(where: Prisma.DpiaWhereInput) {
    const tx = this.db.client, { matrix } = await currentMatrix(tx), p = await this.params.get('deadlines'), now = today(), { access, userId } = actor(), off = substituteOff(await this.params.get('officer'), userId);
    // A lista não precisa dos textos nem de todos os itens. Cada matriz é lida uma vez, não uma por decisão.
    const found = await tx.dpia.findMany({ where: { AND: [this.where(), { current: true }, where] }, select: {
      id: true, seriesId: true, revision: true, processName: true, activityName: true, startDate: true, departmentId: true, inherentP: true, inherentI: true, residualP: true, residualI: true, status: true, submittedBy: true,
      options: { where: { field: 'sensitiveData' }, select: { field: true } }, decisions: { where: { decision: { in: ['APPROVED', 'ADJUSTED'] } }, orderBy: { id: 'asc' }, select: { decision: true, inherentLevel: true, residualLevel: true, matrixId: true } },
    } });
    const matrices = new Map((await tx.riskMatrixVersion.findMany({ where: { id: { in: [...new Set(found.flatMap((d) => d.decisions.flatMap((x) => x.matrixId ?? [])))] } } })).map((x) => [x.id, x]));
    const rows = found.map((d) => ({ ...d, decisions: d.decisions.map((x) => ({ ...x, matrix: x.matrixId ? matrices.get(x.matrixId) : null })) }));
    const last = new Map((await tx.dpia.groupBy({ by: ['seriesId'], where: { seriesId: { in: rows.map((r) => r.seriesId) }, approvedAt: { not: null } }, _max: { approvedAt: true } })).map((x) => [x.seriesId, x._max.approvedAt]));
    return rows.map((d) => {
      const v = this.view(d, matrix), at = last.get(d.seriesId), assessedAt = at ? today(at) : null;
      return {
        id: d.id, processName: d.processName, activityName: d.activityName, sensitive: d.options.length > 0, startDate: toDay(d.startDate),
        inherent: { level: v.inherent.level, name: v.inherent.name, color: v.inherent.color }, residual: { level: v.residual.level, name: v.residual.name, color: v.residual.color },
        status: d.status, revision: d.revision, assessedAt, expired: !!assessedAt && daysBetween(now, addDays(assessedAt, p.dpiaValidityDays)) < 0,
        can: { edit: d.status !== 'PENDING' && inScope(access.edit.dpia, d.departmentId), decide: d.status === 'PENDING' && access.caps.approveDpia && d.submittedBy !== userId && !off },
      };
    });
  }
  async list(q: z.output<typeof dpiaQuery>) {
    const all = await this.summaries({}), k = fold(q.q);
    const hit = all.filter((d) => (!k || fold(d.activityName).includes(k) || fold(d.processName).includes(k)) && (!q.process || d.processName === q.process) && (!q.inherent || d.inherent.level === q.inherent)
      && (!q.residual || d.residual.level === q.residual) && (!q.highResidual || d.residual.level >= 4) && (!q.status || d.status === q.status) && (!q.nature || d.sensitive === (q.nature === 'sensitive')));
    const key: Record<typeof q.sort, (d: (typeof all)[number]) => string | number> = {
      startDate: (d) => d.startDate, name: (d) => `${d.processName} ${d.activityName}`, nature: (d) => Number(d.sensitive), inherent: (d) => d.inherent.level, residual: (d) => d.residual.level, status: (d) => d.status, assessedAt: (d) => d.assessedAt ?? '',
    };
    const f = key[q.sort], sign = q.dir === 'asc' ? 1 : -1;
    hit.sort((a, b) => { const x = f(a), y = f(b); return (typeof x === 'number' ? x - (y as number) : x.localeCompare(String(y), 'pt-BR')) * sign || b.id - a.id; });
    return {
      total: hit.length, items: hit.slice((q.page - 1) * q.size, q.page * q.size),
      levels: [1, 2, 3, 4, 5].map((n) => all.filter((d) => d.residual.level === n).length), pending: all.filter((d) => d.status === 'PENDING').length,
      processes: [...new Set(all.map((d) => d.processName))].sort((a, b) => a.localeCompare(b, 'pt-BR')), matrix: (await currentMatrix(this.db.client)).matrix,
    };
  }
  async stats() { const l = await this.summaries({}); return { high: l.filter((d) => d.residual.level >= 4).length, pending: l.filter((d) => d.status === 'PENDING').length }; }

  private async find(id: number, tx: Tx = this.db.client): Promise<Row> {
    const d = await tx.dpia.findFirst({ where: { AND: [{ id }, this.where()] }, include });
    if (!d) throw notFound();
    return d;
  }
  private audit(d: Row): Record<string, unknown> {
    return {
      processName: d.processName, activityName: d.activityName, startDate: toDay(d.startDate), role: d.role, internationalTransfer: d.internationalTransfer, allDataNecessary: d.allDataNecessary,
      inherent: `${d.inherentP}x${d.inherentI}`, residual: `${d.residualP}x${d.residualI}`, justification: d.justification, status: d.status,
      ...Object.fromEntries(DPIA_OPTION_FIELDS.map((f) => [f, d.options.filter((o) => o.field === f).map((o) => o.item.name)])),
    };
  }
  async detail(id: number) {
    const d = await this.find(id), tx = this.db.client, { access, userId } = actor(), { matrix } = await currentMatrix(tx), v = this.view(d, matrix);
    const series = await tx.dpia.findMany({ where: { AND: [{ seriesId: d.seriesId }, this.where()] }, orderBy: { revision: 'asc' }, include: { decisions: { orderBy: { id: 'asc' }, include: { matrix: true } } } });
    const names = await people(tx, series.flatMap((s) => s.decisions.map((x) => x.actorId))), custom = await this.options.customOf('dpia', [id]);
    const levelName = (x: (typeof series)[number]['decisions'][number], n: number | null) => (n ? (((x.matrix?.matrix as unknown as RiskMatrix | undefined) ?? matrix).levels[n - 1]?.name ?? null) : null);
    const waiting = d.status === 'PENDING' && access.caps.approveDpia, off = waiting && substituteOff(await this.params.get('officer'), userId);
    return {
      id: d.id, version: d.version, revision: d.revision, current: d.current, status: d.status, processName: d.processName, activityName: d.activityName, startDate: toDay(d.startDate), role: d.role,
      internationalTransfer: d.internationalTransfer, allDataNecessary: d.allDataNecessary, justification: d.justification, inherent: v.inherent, residual: v.residual, matrix: v.matrix,
      options: Object.fromEntries(DPIA_OPTION_FIELDS.map((f) => [f, d.options.filter((o) => o.field === f).map((o) => ({ id: o.itemId, name: o.item.name, marker: o.item.marker, status: o.item.status }))])),
      custom: custom.get(id) ?? [],
      history: series.flatMap((s) => s.decisions.map((x) => ({ revision: s.revision, kind: x.decision, opinion: x.opinion, bySubstitute: x.bySubstitute, level: levelName(x, x.residualLevel), previous: levelName(x, x.previousLevel), at: x.createdAt, by: x.actorId ? (names.get(x.actorId) ?? null) : null }))),
      revisions: series.map((s) => ({ id: s.id, revision: s.revision, status: s.status })),
      can: { edit: d.current && d.status !== 'PENDING' && inScope(access.edit.dpia, d.departmentId), decide: waiting && !off && d.submittedBy !== userId, selfSubmitted: waiting && d.submittedBy === userId, substituteOff: off && d.submittedBy !== userId },
    };
  }

  /** As regras das sete etapas valem aqui, não só na tela. */
  private async write(tx: Tx, log: (e: AuditInput) => void, d: DpiaInput, current: Row | null, base: { seriesId: number; revision: number; departmentId: number | null } | null): Promise<number> {
    const { userId } = actor(), cfg = await this.options.formConfig('dpia', tx);
    const input: DpiaInput = { ...d, processName: upper(d.processName), activityName: upper(d.activityName) };
    const missing = dpiaMissing(input, cfg, today());
    if (missing.length) throw invalid(missing.map((m) => ({ field: m.field, code: m.code })));
    const rows: { field: DpiaOptionField; itemId: number; position: number }[] = [], ids = {} as Record<DpiaOptionField, number[]>;
    const old = current ?? (base ? await tx.dpia.findFirst({ where: { seriesId: base.seriesId }, orderBy: { revision: 'desc' }, include }) : null);
    for (const f of DPIA_OPTION_FIELDS) {
      if (DPIA_SINGLE_FIELDS.includes(f) && input.options[f].length > 1) throw invalid([{ field: f, code: 'INVALID' }]);
      ids[f] = await this.options.resolve(tx, log, listOfField('dpia', f)!, f, input.options[f], old?.options.filter((o) => o.field === f).map((o) => o.itemId) ?? [], !DPIA_SINGLE_FIELDS.includes(f));
      rows.push(...ids[f].map((itemId, position) => ({ field: f, itemId, position })));
    }
    if (ids.sharing.length > 1 && (await tx.optionItem.count({ where: { id: { in: ids.sharing }, marker: 'noSharing' } }))) throw invalid([{ field: 'sharing', code: 'EXCLUSIVE' }]);
    if (ids.controls.some((c) => ids.plannedControls.includes(c))) throw invalid([{ field: 'plannedControls', code: 'INVALID' }]);
    if (ids.legalBasis.length) {
      // Com dado sensível valem só as bases do art. 11. Sem ele, só as do art. 7º.
      const b = await tx.optionItem.findUniqueOrThrow({ where: { id: ids.legalBasis[0]! } });
      if (!(ids.sensitiveData.length ? b.appliesSensitive : b.appliesCommon)) throw invalid([{ field: 'legalBasis', code: 'BASIS_NOT_APPLICABLE' }]);
    }
    const inherent = input.inherent!, residual = input.residual!;
    if (!residualAllowed(inherent, ids.controls.length, residual)) throw invalid([{ field: 'residualRisk', code: 'INVALID' }]);
    const data = {
      processName: input.processName, activityName: input.activityName, startDate: fromDay(input.startDate), role: input.role, internationalTransfer: input.internationalTransfer, allDataNecessary: input.allDataNecessary,
      inherentP: inherent.p, inherentI: inherent.i, residualP: residual.p, residualI: residual.i, justification: input.justification, status: 'PENDING', submittedBy: userId, submittedAt: new Date(),
    };
    let id: number;
    if (current) {
      id = current.id;
      if (d.version === undefined) throw invalid([{ field: 'version', code: 'REQUIRED' }]);
      mustChange(await tx.dpia.updateMany({ where: { id, version: d.version, status: 'RETURNED', current: true }, data: { ...data, version: { increment: 1 } } }));
      await tx.dpiaOption.deleteMany({ where: { dpiaId: id } });
    } else {
      const [{ n } = { n: 0 }] = base ? [{ n: base.seriesId }] : await tx.$queryRaw<{ n: number }[]>`SELECT nextval('dpia_series_seq')::int AS n`;
      const departmentId = base ? base.departmentId : (actor().access.departmentIds[0] ?? null);
      id = (await tx.dpia.create({ data: { ...data, seriesId: n, revision: base ? base.revision + 1 : 1, departmentId, createdBy: userId } })).id;
    }
    await tx.dpiaOption.createMany({ data: rows.map((r) => ({ ...r, dpiaId: id })) });
    await this.options.saveCustom(tx, 'dpia', 'dpia', id, input.custom, cfg);
    const { matrix } = await currentMatrix(tx);
    await tx.dpiaDecision.create({ data: { dpiaId: id, decision: 'SUBMITTED', actorId: userId, residualP: residual.p, residualI: residual.i, residualLevel: levelOf(matrix, residual) } });
    const after = await tx.dpia.findUniqueOrThrow({ where: { id }, include });
    log({ module: 'dpia', action: current ? 'dpia_updated' : base ? 'dpia_reassessed' : 'dpia_created', entityType: 'dpia', entityId: id, ...diff(old ? this.audit(old) : null, this.audit(after)) });
    return id;
  }
  async create(d: DpiaInput, key?: string): Promise<{ id: number }> {
    const { access, userId } = actor();
    // Quem só alcança o próprio departamento precisa de um, ou não veria o que cadastrou.
    if (access.edit.dpia !== 'all' && !access.departmentIds.length) throw refuse('NO_DEPARTMENT');
    return this.db.once(key, userId, async (tx, log) => ({ id: await this.write(tx, log, d, null, null) }));
  }
  /** Devolvido: corrige a mesma versão. Aprovado: cria nova versão e preserva a anterior. */
  async update(id: number, d: DpiaInput): Promise<{ id: number }> {
    return this.db.tx(async (tx, log) => {
      const cur = await this.find(id, tx);
      if (!inScope(actor().access.edit.dpia, cur.departmentId) || !cur.current) throw notFound();
      if (cur.status === 'PENDING') throw refuse('DPIA_PENDING');
      if (cur.status === 'RETURNED') return { id: await this.write(tx, log, d, cur, null) };
      mustChange(await tx.dpia.updateMany({ where: { id, version: d.version ?? -1, current: true }, data: { current: false, version: { increment: 1 } } }));
      return { id: await this.write(tx, log, d, null, { seriesId: cur.seriesId, revision: cur.revision, departmentId: cur.departmentId }) };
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
    const inherent = { p: cur.inherentP, i: cur.inherentI }, proposed = { p: cur.residualP, i: cur.residualI }, pos = d.position ?? proposed;
    const approve = d.action === 'approve', adjusted = approve && (pos.p !== proposed.p || pos.i !== proposed.i);
    if (approve && (!isPosition(pos) || !residualAllowed(inherent, cur.options.filter((o) => o.field === 'controls').length, pos))) throw invalid([{ field: 'residualRisk', code: 'INVALID' }]);
    if ((!approve || adjusted) && !d.opinion) throw invalid([{ field: 'opinion', code: 'REQUIRED' }]);
    const reauthMinutes = (await this.params.get('security')).reauthMinutes;
    return this.db.tx(async (tx, log) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(746102)`;
      const current = await currentMatrix(tx), matrix = current.matrix;
      let matrixId = current.id;
      const level = levelOf(matrix, pos), before = levelOf(matrix, proposed);
      if (approve && level >= 4 && !recentAuth(reauthMinutes)) throw new AppError('REAUTH_REQUIRED', 403);
      if (approve && matrixId === null) matrixId = (await tx.riskMatrixVersion.create({ data: { matrix: matrix as unknown as Prisma.InputJsonValue } })).id;
      mustChange(await tx.dpia.updateMany({ where: { id, version: d.version, status: 'PENDING', current: true, OR: [{ submittedBy: null }, { submittedBy: { not: userId } }] },
        data: { status: approve ? 'APPROVED' : 'RETURNED', version: { increment: 1 }, ...(approve ? { residualP: pos.p, residualI: pos.i, approvedAt: new Date() } : {}) } }));
      const decision = approve ? (adjusted ? 'ADJUSTED' : 'APPROVED') : 'RETURNED';
      await tx.dpiaDecision.create({ data: { dpiaId: id, decision, opinion: d.opinion, actorId: userId, bySubstitute, ...(approve ? { inherentLevel: levelOf(matrix, inherent), residualP: pos.p, residualI: pos.i, residualLevel: level, matrixId, ...(adjusted ? { previousLevel: before } : {}) } : {}) } });
      log({ module: 'dpia', action: approve ? 'dpia_approved' : 'dpia_returned', entityType: 'dpia', entityId: id, actorType: bySubstitute ? 'substitute' : 'user', before: { status: 'PENDING', residual: `${proposed.p}x${proposed.i}` }, after: { status: approve ? 'APPROVED' : 'RETURNED', ...(approve ? { residual: `${pos.p}x${pos.i}`, level, matrixId } : {}) }, severity: approve && level >= 4 ? 6 : 4 });
      return { id };
    });
  }
}
