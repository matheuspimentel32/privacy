import { Inject, Injectable } from '@nestjs/common';
import { ACTIVITY_OPTION_FIELDS, addDays, activityDisplayStatus, type ActivityDisplayStatus, type ActivityOptionField, type ActivityStatus, daysBetween, type Mechanism, fromDay, type Parameters, reviewValidUntil, TIME_ZONE, today, toDay } from '@csd/shared';
import type { Scope } from '../auth/access.js';
import { Db, Prisma, type Tx } from '../core/db.js';
import { Params } from '../core/params.js';

export interface Item { id: number; name: string; marker: string | null; appliesSensitive: boolean; status: string; recognition: string }
/** Garantia de um país fora do Brasil. */
export interface Transfer { itemId: number; country: string; mechanism: Mechanism; contractRef: string; explanation: string }
/** O que falta: país sem garantia, garantia a definir com o Encarregado ou reconhecimento que deixou de constar. */
export interface TransferPending { country: string; kind: 'MISSING' | 'UNKNOWN' | 'REVOKED' }
export interface ActivityRecord {
  id: number; version: number; name: string; description: string; departmentId: number; departmentName: string; processId: number; processName: string;
  noPersonalData: boolean; role: string | null; essential: boolean | null; disposal: boolean | null; encryption: boolean | null; dpiaNeed: string;
  status: ActivityStatus; displayStatus: ActivityDisplayStatus; reviewedAt: string | null; validUntil: string | null; expiresInDays: number | null; expiring: boolean; editedAt: string; editedBy: number | null;
  options: Record<ActivityOptionField, Item[]>; transfers: Transfer[]; transferPending: TransferPending[];
}
export type ActivityLine = Pick<ActivityRecord, 'id' | 'version' | 'name' | 'status' | 'displayStatus' | 'reviewedAt' | 'expiresInDays' | 'editedBy' | 'processId' | 'processName' | 'departmentId'>;
export interface ItemCount { id: number; name: string; count: number }
/** O Prisma grava a hora em UTC sem o fuso. Passar por `timestamp` dá o mesmo dia, seja qual for o fuso configurado no banco. */
const REVIEW_DAY = Prisma.sql`to_char(a.reviewed_at::timestamp AT TIME ZONE 'UTC' AT TIME ZONE ${TIME_ZONE}::text, 'YYYY-MM-DD')`;
/** Atividade que requer DPIA e não tem nenhuma versão aprovada. */
export const WITHOUT_DPIA = Prisma.sql`a.dpia_need = 'REQUIRED' AND NOT EXISTS (SELECT 1 FROM dpia x WHERE x.activity_id = a.id AND x.status IN ('APPROVED', 'ACCEPTED'))`;
/** País da atividade que ainda pede garantia. A mesma regra de `transferPending`, para contar e filtrar no banco. */
const pendingTransfer = (gap: Prisma.Sql) => Prisma.sql`NOT a.no_personal_data AND EXISTS (SELECT 1 FROM activity_option l JOIN option_item i ON i.id = l.item_id
  LEFT JOIN activity_transfer t ON t.activity_id = l.activity_id AND t.item_id = l.item_id WHERE l.activity_id = a.id AND l.field = 'locations' AND i.marker IS DISTINCT FROM 'brazil' AND ${gap})`;
export const TRANSFER_PENDING = pendingTransfer(Prisma.sql`(t.mechanism IS NULL OR t.mechanism = 'UNKNOWN' OR (t.mechanism = 'RECOGNIZED' AND i.recognition = ''))`);
export const TRANSFER_UNKNOWN = pendingTransfer(Prisma.sql`t.mechanism = 'UNKNOWN'`);
interface LoadOptions { fields?: readonly ActivityOptionField[]; skip?: number; take?: number }
/** Recorte de uma consulta: atividades com algum item no campo, ou com um item específico. */
export interface Having { field: ActivityOptionField; itemId?: number | undefined }
/**
 * Leitura única do inventário, já limitada aos departamentos da pessoa.
 * `load` traz fichas: peça só os campos que vai usar. Para contar, use `status`, `count` e `items`, que somam no banco.
 */
@Injectable()
export class InventoryReader {
  constructor(@Inject(Db) private readonly db: Db, @Inject(Params) private readonly params: Params) {}

  async load(scope: Scope, where: Prisma.ActivityWhereInput = {}, tx: Tx = this.db.client, { fields = ACTIVITY_OPTION_FIELDS, ...page }: LoadOptions = {}): Promise<ActivityRecord[]> {
    if (scope !== 'all' && !scope.length) return [];
    const p = await this.params.get('deadlines', tx), now = today();
    const rows = await tx.activity.findMany({
      where: { AND: [scope === 'all' ? {} : { process: { departmentId: { in: scope } } }, where] },
      include: { process: { select: { name: true, departmentId: true, department: { select: { name: true } } } } },
      orderBy: [{ process: { department: { name: 'asc' } } }, { process: { name: 'asc' } }, { name: 'asc' }], ...page,
    });
    const links = new Map<number, { field: string; items: number[] }[]>(), items = new Map<number, Item>();
    if (rows.length && fields.length) {
      const found = await tx.$queryRaw<{ activity: number; field: string; items: number[] }[]>`
        SELECT activity_id AS activity, field, array_agg(item_id ORDER BY position, item_id) AS items FROM activity_option
        WHERE activity_id = ANY(${rows.map((a) => a.id)}::int[]) AND field = ANY(${[...fields]}::text[]) GROUP BY activity_id, field`;
      for (const l of found) { const own = links.get(l.activity); if (own) own.push(l); else links.set(l.activity, [l]); }
      for (const i of await tx.optionItem.findMany({ where: { id: { in: [...new Set(found.flatMap((l) => l.items))] } }, select: { id: true, name: true, marker: true, appliesSensitive: true, status: true, recognition: true } })) items.set(i.id, i);
    }
    const saved = new Map<number, Omit<Transfer, 'country'>[]>();
    if (rows.length && fields.includes('locations')) for (const { activityId, mechanism, ...r } of await tx.activityTransfer.findMany({ where: { activityId: { in: rows.map((a) => a.id) } } })) saved.set(activityId, [...(saved.get(activityId) ?? []), { ...r, mechanism: mechanism as Mechanism }]);
    return rows.map((a) => {
      const options = Object.fromEntries(ACTIVITY_OPTION_FIELDS.map((f) => [f, [] as Item[]])) as Record<ActivityOptionField, Item[]>;
      for (const o of links.get(a.id) ?? []) for (const id of o.items) { const item = items.get(id); if (item) options[o.field as ActivityOptionField]?.push(item); }
      const abroad = a.noPersonalData ? [] : options.locations.filter((l) => l.marker !== 'brazil'), own = saved.get(a.id) ?? [];
      const transfers = abroad.flatMap((l) => { const r = own.find((x) => x.itemId === l.id); return r ? [{ ...r, country: l.name }] : []; });
      const transferPending = abroad.flatMap((l): TransferPending[] => { const m = own.find((x) => x.itemId === l.id)?.mechanism, kind = !m ? 'MISSING' : m === 'UNKNOWN' ? 'UNKNOWN' : m === 'RECOGNIZED' && !l.recognition ? 'REVOKED' : null; return kind ? [{ country: l.name, kind }] : []; });
      const reviewed = a.reviewedAt ? today(a.reviewedAt) : null, status = a.status as ActivityStatus;
      const validUntil = status === 'REVIEWED' && reviewed ? reviewValidUntil(reviewed, p) : null, expiresInDays = validUntil ? daysBetween(now, validUntil) : null;
      return {
        id: a.id, version: a.version, name: a.name, description: a.description, departmentId: a.process.departmentId, departmentName: a.process.department.name, processId: a.processId, processName: a.process.name,
        noPersonalData: a.noPersonalData, role: a.role, essential: a.essential, disposal: a.disposal, encryption: a.encryption, dpiaNeed: a.dpiaNeed, status,
        displayStatus: activityDisplayStatus(status, reviewed, now, p), reviewedAt: reviewed,
        validUntil, expiresInDays, expiring: expiresInDays !== null && expiresInDays >= 0 && expiresInDays <= p.reviewWarningDays,
        editedAt: toDay(a.editedAt), editedBy: a.editedBy, options, transfers, transferPending,
      };
    });
  }
  /** Condição de departamento das consultas somadas no banco. */
  private within(scope: Scope): Prisma.Sql { return scope === 'all' ? Prisma.sql`true` : Prisma.sql`a.process_id IN (SELECT id FROM process WHERE department_id = ANY(${scope}::int[]))`; }
  private having(h: Having): Prisma.Sql {
    return Prisma.sql`EXISTS (SELECT 1 FROM activity_option h WHERE h.activity_id = a.id AND h.field = ${h.field} ${h.itemId ? Prisma.sql`AND h.item_id = ${h.itemId}` : Prisma.empty})`;
  }
  /** Uma linha por atividade, sem os itens. Para lista e avisos. */
  async lines(scope: Scope, only: Prisma.Sql = Prisma.sql`true`): Promise<ActivityLine[]> {
    const p = await this.params.get('deadlines'), now = today(), known = new Map<string, Pick<ActivityLine, 'displayStatus' | 'expiresInDays'>>();
    const rows = await this.db.client.$queryRaw<Omit<ActivityLine, 'displayStatus' | 'expiresInDays'>[]>`
      SELECT a.id, a.version, a.name, a.status, a.edited_by AS "editedBy", ${REVIEW_DAY} AS "reviewedAt",
        p.id AS "processId", p.name AS "processName", p.department_id AS "departmentId"
      FROM activity a JOIN process p ON p.id = a.process_id JOIN department d ON d.id = p.department_id WHERE ${this.within(scope)} AND ${only} ORDER BY d.name, p.name, a.name`;
    return rows.map((r) => {
      const k = `${r.status}${r.reviewedAt}`; let v = known.get(k);
      if (!v) known.set(k, v = { displayStatus: activityDisplayStatus(r.status, r.reviewedAt, now, p), expiresInDays: r.status === 'REVIEWED' && r.reviewedAt ? daysBetween(now, reviewValidUntil(r.reviewedAt, p)) : null });
      return { ...r, ...v };
    });
  }
  /** O que precisa de aviso: devolvidas e revisões no fim do prazo. */
  async due(scope: Scope): Promise<ActivityLine[]> {
    return this.lines(scope, Prisma.sql`(a.status = 'RETURNED' OR (a.status = 'REVIEWED' AND a.reviewed_at < ${reviewedUntil(lastDueReview(await this.params.get('deadlines')))}))`);
  }
  /** Primeiros dados de cada atividade, com os sensíveis na frente, e a quantidade total. */
  async nature(ids: number[], size: number): Promise<Map<number, { shown: { name: string; sensitive: boolean }[]; total: number }>> {
    if (!ids.length) return new Map();
    const rows = await this.db.client.$queryRaw<{ activity: number; items: number[]; sensitive: number; total: number }[]>`
      SELECT activity_id AS activity, (array_agg(item_id ORDER BY field = 'personalData', position, item_id))[1:${size}::int] AS items, (count(*) FILTER (WHERE field = 'sensitiveData'))::int AS sensitive, count(*)::int AS total
      FROM activity_option WHERE activity_id = ANY(${ids}::int[]) AND field IN ('sensitiveData', 'personalData') GROUP BY activity_id`;
    const names = new Map((await this.db.client.optionItem.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => r.items))] } }, select: { id: true, name: true } })).map((i) => [i.id, i.name]));
    return new Map(rows.map((r) => [r.activity, { shown: r.items.map((id, n) => ({ name: names.get(id) ?? '', sensitive: n < r.sensitive })), total: r.total }]));
  }
  /** Quantidade por departamento e situação exibida. A regra de validade é a mesma da ficha. */
  async status(scope: Scope): Promise<{ departmentId: number; displayStatus: ActivityDisplayStatus; count: number }[]> {
    const p = await this.params.get('deadlines'), now = today();
    const rows = await this.db.client.$queryRaw<{ departmentId: number; status: ActivityStatus; day: string | null; count: number }[]>`
      SELECT p.department_id AS "departmentId", a.status, ${REVIEW_DAY} AS day, count(*)::int AS count
      FROM activity a JOIN process p ON p.id = a.process_id WHERE ${this.within(scope)} GROUP BY 1, 2, 3`;
    return rows.map((r) => ({ departmentId: r.departmentId, displayStatus: activityDisplayStatus(r.status, r.day, now, p), count: r.count }));
  }
  async totals(scope: Scope): Promise<{ total: number; pending: number }> {
    const rows = await this.status(scope), sum = (l: typeof rows) => l.reduce((n, r) => n + r.count, 0);
    return { total: sum(rows), pending: sum(rows.filter(needsReview)) };
  }
  async count(scope: Scope, ...all: Having[]): Promise<number> {
    const [r] = await this.db.client.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM activity a WHERE ${Prisma.join([this.within(scope), ...all.map((h) => this.having(h))], ' AND ')}`;
    return r?.n ?? 0;
  }
  /** Quantidade de atividades em uma condição, como `WITHOUT_DPIA`. */
  async matching(scope: Scope, only: Prisma.Sql): Promise<number> {
    const [r] = await this.db.client.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM activity a WHERE ${this.within(scope)} AND ${only}`;
    return r?.n ?? 0;
  }
  /** Itens mais usados em cada campo, no recorte pedido. */
  async items(scope: Scope, fields: readonly ActivityOptionField[], only?: Having): Promise<Record<string, ItemCount[]>> {
    const rows = await this.db.client.$queryRaw<(ItemCount & { field: string })[]>`
      SELECT c.field, c.item_id AS id, i.name, c.count FROM (
        SELECT o.field, o.item_id, count(*)::int AS count FROM activity_option o JOIN activity a ON a.id = o.activity_id
        WHERE o.field = ANY(${[...fields]}::text[]) AND ${this.within(scope)} ${only ? Prisma.sql`AND ${this.having(only)}` : Prisma.empty} GROUP BY 1, 2) c JOIN option_item i ON i.id = c.item_id`;
    return Object.fromEntries(fields.map((f) => [f, rows.filter((r) => r.field === f).map(({ id, name, count }) => ({ id, name, count })).sort(mostUsed)]));
  }
}
const names = new Intl.Collator('pt-BR'), mostUsed = (a: ItemCount, b: ItemCount): number => b.count - a.count || names.compare(a.name, b.name);
/** Último dia de revisão que já pede aviso. Quem foi revisado depois dele ainda está longe de vencer. */
function lastDueReview(p: Parameters['deadlines'], now = today()): string {
  let day = now; while (daysBetween(now, reviewValidUntil(day, p)) > p.reviewWarningDays) day = addDays(day, -1);
  return day;
}
/** Revisões feitas até o dia, com folga para o fuso. O corte exato continua na ficha. */
const reviewedUntil = (day: string): Date => fromDay(addDays(day, 2));
/** Pendente de revisão: tudo que não está com revisão válida. */
export const needsReview = (a: Pick<ActivityRecord, 'displayStatus'>): boolean => a.displayStatus !== 'REVIEWED';
export function countItems(list: ActivityRecord[], field: ActivityOptionField): ItemCount[] {
  const m = new Map<number, ItemCount>();
  for (const a of list) for (const i of a.options[field]) { const c = m.get(i.id) ?? { id: i.id, name: i.name, count: 0 }; c.count++; m.set(i.id, c); }
  return [...m.values()].sort(mostUsed);
}
