import { Inject, Injectable } from '@nestjs/common';
import { type ActivityOptionField, LOOKUP, type LookupDimension } from '@csd/shared';
import type { Scope } from '../auth/access.js';
import { countItems, InventoryReader, type ActivityRecord } from '../inventory/reader.js';

@Injectable()
export class LookupService {
  constructor(@Inject(InventoryReader) private readonly reader: InventoryReader) {}
  private pick(all: ActivityRecord[], dim: LookupDimension, itemId?: number): ActivityRecord[] {
    return all.filter((a) => (itemId ? a.options[dim].some((i) => i.id === itemId) : a.options[dim].length > 0));
  }
  async search(scope: Scope, dim: LookupDimension, itemId: number | undefined, page: number, size: number) {
    const all = await this.reader.load(scope), hit = this.pick(all, dim, itemId), def = LOOKUP[dim], values = countItems(all, dim);
    const chosen = itemId ? values.find((v) => v.id === itemId) : undefined;
    const legit = dim === 'legalBases' && itemId ? hit.some((a) => a.options.legalBases.some((b) => b.id === itemId && b.marker === 'legitimateInterest')) : false;
    return {
      dimension: dim, item: chosen ? { id: chosen.id, name: chosen.name } : null, values, total: hit.length,
      summaries: def.summaries.map((field) => ({ field, items: countItems(hit, field) })), columns: def.columns,
      sensitiveWithLegitimateInterest: legit ? hit.filter((a) => a.options.sensitiveData.length).length : 0,
      rows: hit.slice((page - 1) * size, page * size).map((a) => ({ id: a.id, department: a.departmentName, process: a.processName, name: a.name, cells: Object.fromEntries(def.columns.map((c) => [c, a.options[c].map((i) => i.name)])) })),
    };
  }
  async table(scope: Scope, dim: LookupDimension, itemId?: number): Promise<{ columns: ActivityOptionField[]; rows: string[][]; item: string | null }> {
    const all = await this.reader.load(scope), hit = this.pick(all, dim, itemId), columns = LOOKUP[dim].columns;
    return { columns, item: itemId ? (hit[0]?.options[dim].find((i) => i.id === itemId)?.name ?? null) : null, rows: hit.map((a) => [a.departmentName, a.processName, a.name, ...columns.map((c) => a.options[c].map((i) => i.name).join('; ') || '—')]) };
  }
}
