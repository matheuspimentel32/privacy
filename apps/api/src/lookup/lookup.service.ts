import { Inject, Injectable } from '@nestjs/common';
import { type ActivityOptionField, LOOKUP, type LookupDimension } from '@csd/shared';
import type { Scope } from '../auth/access.js';
import { Db } from '../core/db.js';
import { type Having, InventoryReader } from '../inventory/reader.js';

@Injectable()
export class LookupService {
  constructor(@Inject(Db) private readonly db: Db, @Inject(InventoryReader) private readonly reader: InventoryReader) {}

  async search(scope: Scope, dim: LookupDimension, itemId: number | undefined, page: number, size: number) {
    const def = LOOKUP[dim], only: Having = { field: dim, itemId }, legitId = dim === 'legalBases' && itemId ? (await this.db.client.optionItem.findUnique({ where: { marker: 'legitimateInterest' }, select: { id: true } }))?.id : undefined;
    const [values, total, summaries, rows, sensitive] = await Promise.all([
      this.reader.items(scope, [dim]), this.reader.count(scope, only), this.reader.items(scope, def.summaries, only),
      this.reader.load(scope, this.where(only), this.db.client, { fields: def.columns, skip: (page - 1) * size, take: size }),
      legitId === itemId && itemId ? this.reader.count(scope, only, { field: 'sensitiveData' }) : 0,
    ]);
    const chosen = itemId ? values[dim]!.find((v) => v.id === itemId) : undefined;
    return {
      dimension: dim, item: chosen ? { id: chosen.id, name: chosen.name } : null, values: values[dim]!, total,
      summaries: def.summaries.map((field) => ({ field, items: summaries[field]! })), columns: def.columns, sensitiveWithLegitimateInterest: sensitive,
      rows: rows.map((a) => ({ id: a.id, department: a.departmentName, process: a.processName, name: a.name, cells: Object.fromEntries(def.columns.map((c) => [c, a.options[c].map((i) => i.name)])) })),
    };
  }
  private where(h: Having) { return { options: { some: { field: h.field, ...(h.itemId ? { itemId: h.itemId } : {}) } } }; }
  async table(scope: Scope, dim: LookupDimension, itemId?: number): Promise<{ columns: ActivityOptionField[]; rows: string[][]; item: string | null }> {
    const { columns } = LOOKUP[dim], hit = await this.reader.load(scope, this.where({ field: dim, itemId }), this.db.client, { fields: [dim, ...columns] });
    return { columns, item: itemId ? (hit[0]?.options[dim].find((i) => i.id === itemId)?.name ?? null) : null, rows: hit.map((a) => [a.departmentName, a.processName, a.name, ...columns.map((c) => a.options[c].map((i) => i.name).join('; ') || '—')]) };
  }
}
