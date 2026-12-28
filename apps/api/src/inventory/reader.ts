import { Inject, Injectable } from '@nestjs/common';
import { ACTIVITY_OPTION_FIELDS, activityDisplayStatus, type ActivityDisplayStatus, type ActivityOptionField, type ActivityStatus, daysBetween, reviewValidUntil, today, toDay } from '@csd/shared';
import type { Scope } from '../auth/access.js';
import { Db, type Prisma, type Tx } from '../core/db.js';
import { Params } from '../core/params.js';

export interface Item { id: number; name: string; marker: string | null; appliesSensitive: boolean; status: string }
export interface ActivityRecord {
  id: number; version: number; name: string; description: string; departmentId: number; departmentName: string; processId: number; processName: string;
  noPersonalData: boolean; role: string | null; essential: boolean | null; disposal: boolean | null; encryption: boolean | null; dpiaNeed: string;
  status: ActivityStatus; displayStatus: ActivityDisplayStatus; reviewedAt: string | null; validUntil: string | null; expiresInDays: number | null; expiring: boolean; editedAt: string; editedBy: number | null;
  options: Record<ActivityOptionField, Item[]>;
}
/** Leitura única do inventário, já limitada aos departamentos da pessoa. Usada em lista, painel, consulta e exportação. */
@Injectable()
export class InventoryReader {
  constructor(@Inject(Db) private readonly db: Db, @Inject(Params) private readonly params: Params) {}

  async load(scope: Scope, where: Prisma.ActivityWhereInput = {}, tx: Tx = this.db.client): Promise<ActivityRecord[]> {
    if (scope !== 'all' && !scope.length) return [];
    const p = await this.params.get('deadlines', tx), now = today();
    const rows = await tx.activity.findMany({
      where: { AND: [scope === 'all' ? {} : { process: { departmentId: { in: scope } } }, where] },
      include: { process: { include: { department: true } }, options: { orderBy: { position: 'asc' }, include: { item: { select: { id: true, name: true, marker: true, appliesSensitive: true, status: true } } } } },
      orderBy: [{ process: { department: { name: 'asc' } } }, { process: { name: 'asc' } }, { name: 'asc' }],
    });
    return rows.map((a) => {
      const options = Object.fromEntries(ACTIVITY_OPTION_FIELDS.map((f) => [f, [] as Item[]])) as Record<ActivityOptionField, Item[]>;
      for (const o of a.options) options[o.field as ActivityOptionField]?.push(o.item);
      const reviewed = a.reviewedAt ? today(a.reviewedAt) : null, status = a.status as ActivityStatus;
      const validUntil = status === 'REVIEWED' && reviewed ? reviewValidUntil(reviewed, p) : null, expiresInDays = validUntil ? daysBetween(now, validUntil) : null;
      return {
        id: a.id, version: a.version, name: a.name, description: a.description, departmentId: a.process.departmentId, departmentName: a.process.department.name, processId: a.processId, processName: a.process.name,
        noPersonalData: a.noPersonalData, role: a.role, essential: a.essential, disposal: a.disposal, encryption: a.encryption, dpiaNeed: a.dpiaNeed, status,
        displayStatus: activityDisplayStatus(status, reviewed, now, p), reviewedAt: reviewed,
        validUntil, expiresInDays, expiring: expiresInDays !== null && expiresInDays >= 0 && expiresInDays <= p.reviewWarningDays,
        editedAt: toDay(a.editedAt), editedBy: a.editedBy, options,
      };
    });
  }
}
/** Pendente de revisão: tudo que não está com revisão válida. */
export const needsReview = (a: Pick<ActivityRecord, 'displayStatus'>): boolean => a.displayStatus !== 'REVIEWED';
export function countItems(list: ActivityRecord[], field: ActivityOptionField): { id: number; name: string; count: number }[] {
  const m = new Map<number, { id: number; name: string; count: number }>();
  for (const a of list) for (const i of a.options[field]) { const c = m.get(i.id) ?? { id: i.id, name: i.name, count: 0 }; c.count++; m.set(i.id, c); }
  return [...m.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'pt-BR'));
}
