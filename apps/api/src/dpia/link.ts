import { Inject, Injectable } from '@nestjs/common';
import { type ActivityOptionField, type DpiaDisplayStatus, type DpiaOptionField, fold, today, toDay } from '@csd/shared';
import type { Scope } from '../auth/access.js';
import type { AuditInput } from '../core/audit.js';
import { actor } from '../core/context.js';
import { mustChange, type Prisma, type Tx } from '../core/db.js';
import { refuse } from '../core/errors.js';
import { type ActivityRecord, InventoryReader, type Transfer } from '../inventory/reader.js';

type Log = (e: AuditInput) => void;
/** Campo do DPIA e o campo do inventário de onde ele vem. */
const COPIED = [
  ['personalData', 'personalData'], ['sensitiveData', 'sensitiveData'], ['subjects', 'subjects'], ['purposes', 'purposes'],
  ['legalBasis', 'legalBases'], ['sharing', 'sharing'], ['retention', 'retention'], ['controls', 'controls'],
] as const satisfies [DpiaOptionField, ActivityOptionField][];
export type CopiedField = (typeof COPIED)[number][0];
const SCALARS = ['processName', 'activityName', 'role', 'internationalTransfer'] as const;
/** O que o DPIA recebe da atividade. */
export interface Source { processName: string; activityName: string; role: string | null; internationalTransfer: boolean | null; options: Record<CopiedField, number[]> }
type Compared = Pick<Prisma.DpiaGetPayload<{ include: { options: true } }>, 'processName' | 'activityName' | 'role' | 'internationalTransfer' | 'source' | 'transfers'> & { options: { field: string; itemId: number }[] };

/** DPIA ligado segue o departamento da atividade. Sem vínculo, vale o de quem cadastrou. */
export const dpiaIn = (s: Scope): Prisma.DpiaWhereInput => (s === 'all' ? {} : { OR: [{ activityId: null, departmentId: { in: s } }, { activity: { process: { departmentId: { in: s } } } }] });
/** O aceite vence depois da data de reavaliação. */
export const shownStatus = (status: string, reassessOn: Date | null | undefined): DpiaDisplayStatus => (status === 'ACCEPTED' && reassessOn && toDay(reassessOn) < today() ? 'ACCEPTANCE_EXPIRED' : (status as DpiaDisplayStatus));
const same = (a: unknown, b: unknown): boolean => { const k = (v: unknown) => JSON.stringify(Array.isArray(v) ? [...(v as number[])].sort((x, y) => x - y) : v); return k(a) === k(b); };
const blank = (v: unknown): boolean => v === null || v === '' || (Array.isArray(v) && !v.length);

/** Transferência internacional da atividade, como fica guardada no DPIA. */
export const transfersOf = (a: ActivityRecord): string => JSON.stringify(a.transfers.map(({ itemId: _i, ...t }) => t));
export const readTransfers = (s: string | null): Omit<Transfer, 'itemId'>[] => (s ? (JSON.parse(s) as Omit<Transfer, 'itemId'>[]) : []);

/** Ligação entre a atividade do inventário e o DPIA dela. */
@Injectable()
export class DpiaLink {
  constructor(@Inject(InventoryReader) private readonly reader: InventoryReader) {}

  /** O DPIA em vigor ou em andamento da atividade. Cancelado não conta. */
  live(tx: Tx, activityId: number) { return tx.dpia.findFirst({ where: { activityId, current: true, status: { not: 'CANCELED' } }, select: { id: true, status: true, version: true, decisions: { where: { decision: 'RISK_ACCEPTED' }, select: { reassessOn: true } } } }); }
  /** Trava a atividade, para que dois pedidos simultâneos não criem dois DPIAs. */
  async activity(tx: Tx, scope: Scope, id: number): Promise<ActivityRecord | undefined> {
    await tx.$queryRaw`SELECT 1 FROM activity WHERE id = ${id} FOR UPDATE`;
    return (await this.reader.load(scope, { id }, tx))[0];
  }
  async source(tx: Tx, a: ActivityRecord): Promise<Source> {
    const ids = Object.fromEntries(COPIED.map(([to, from]) => [to, a.options[from].map((i) => i.id)])) as Record<CopiedField, number[]>, sensitive = ids.sensitiveData.length > 0;
    // Só segue a base que o DPIA aceita: com dado sensível, art. 11. Sem ele, art. 7º.
    const bases = new Set((await tx.optionItem.findMany({ where: { id: { in: ids.legalBasis }, ...(sensitive ? { appliesSensitive: true } : { appliesCommon: true }) }, select: { id: true } })).map((i) => i.id));
    ids.legalBasis = ids.legalBasis.filter((id) => bases.has(id));
    // As listas de retenção são diferentes: copia só se houver item ativo com o mesmo nome.
    const [keep] = a.options.retention, twin = keep && (await tx.optionItem.findFirst({ where: { listKey: 'retentionDpia', nameKey: fold(keep.name), active: true, status: 'OFFICIAL' }, select: { id: true } }));
    ids.retention = twin ? [twin.id] : [];
    const places = a.options.locations;
    return { processName: a.processName, activityName: a.name, role: a.role, internationalTransfer: places.length ? places.some((l) => l.marker !== 'brazil') : null, options: ids };
  }

  async create(tx: Tx, log: Log, a: ActivityRecord): Promise<number> {
    const { userId } = actor(), { options, ...s } = await this.source(tx, a);
    const [{ n } = { n: 0 }] = await tx.$queryRaw<{ n: number }[]>`SELECT nextval('dpia_series_seq')::int AS n`;
    const { id } = await tx.dpia.create({ data: { ...s, seriesId: n, activityId: a.id, source: JSON.stringify({ ...s, options }), transfers: transfersOf(a), justification: '', status: 'DRAFT', createdBy: userId } });
    await tx.dpiaOption.createMany({ data: Object.entries(options).flatMap(([field, ids]) => ids.map((itemId, position) => ({ dpiaId: id, field, itemId, position }))) });
    await tx.dpiaDecision.create({ data: { dpiaId: id, decision: 'CREATED', actorId: userId } });
    log({ module: 'dpia', action: 'dpia_created', entityType: 'dpia', entityId: id, after: { status: 'DRAFT', activityId: a.id, processName: s.processName, activityName: s.activityName } });
    return id;
  }
  /** Só o rascunho, que nunca foi enviado, pode ser cancelado. */
  async cancel(tx: Tx, log: Log, d: { id: number; version: number }, decision: 'CANCELED' | 'REPLACED', opinion: string): Promise<void> {
    mustChange(await tx.dpia.updateMany({ where: { id: d.id, version: d.version, status: 'DRAFT' }, data: { status: 'CANCELED', version: { increment: 1 } } }));
    await tx.dpiaDecision.create({ data: { dpiaId: d.id, decision, opinion, actorId: actor().userId } });
    log({ module: 'dpia', action: 'dpia_canceled', entityType: 'dpia', entityId: d.id, before: { status: 'DRAFT' }, after: { status: 'CANCELED' }, reason: decision === 'REPLACED' ? 'replaced' : 'not_required', severity: 4 });
  }
  /** Chamado a cada gravação da atividade, na mesma transação. Devolve o rascunho criado. */
  async saved(tx: Tx, log: Log, a: ActivityRecord, reason = ''): Promise<number | null> {
    if (a.dpiaNeed === 'TO_ASSESS') return null;
    const open = await this.live(tx, a.id);
    if (a.dpiaNeed === 'REQUIRED') return open ? null : this.create(tx, log, a);
    // DPIA já enviado ou aprovado não muda: quem aprova recebe o aviso da divergência.
    if (open?.status === 'DRAFT') { if (!reason) throw refuse('DPIA_DRAFT_OPEN'); await this.cancel(tx, log, open, 'CANCELED', reason); }
    return null;
  }

  /**
   * Campos em que a atividade mudou depois da cópia e que continuam diferentes no DPIA.
   * No DPIA antigo, vinculado depois, não há cópia: compara com o que a atividade informa.
   */
  async changes(tx: Tx, d: Compared, a: ActivityRecord): Promise<{ now: Source; fields: (keyof Omit<Source, 'options'> | CopiedField | 'transfers')[] }> {
    const now = await this.source(tx, a), was = d.source ? (JSON.parse(d.source) as Source) : null;
    const differs = (n: unknown, mine: unknown, w: unknown) => !same(n, mine) && (was ? !same(n, w) : !blank(n));
    return { now, fields: [...SCALARS.filter((k) => differs(now[k], d[k], was?.[k])), ...COPIED.map(([k]) => k).filter((k) => differs(now.options[k], d.options.filter((o) => o.field === k).map((o) => o.itemId), was?.options[k])), ...(transfersOf(a) === (d.transfers ?? '[]') ? [] : ['transfers' as const])] };
  }
}
