import { Inject, Injectable } from '@nestjs/common';
import { type ActivityOptionField, LOOKUP, type LookupColumn, type LookupDimension, translate } from '@csd/shared';
import type { Scope } from '../auth/access.js';
import { Db } from '../core/db.js';
import { type ActivityRecord, type Having, InventoryReader } from '../inventory/reader.js';

const isTransfer = (c: LookupColumn): c is 'transferMechanism' | 'transferContract' => c.startsWith('transfer');
const fieldsOf = (l: LookupColumn[]): ActivityOptionField[] => l.map((c) => (isTransfer(c) ? 'locations' : c));
/** Garantia e contrato do país consultado. Sem país escolhido, cada valor traz o nome do país. */
function cell(a: ActivityRecord, c: LookupColumn, itemId?: number): string[] {
  if (!isTransfer(c)) return a.options[c].map((i) => i.name);
  return a.transfers.filter((t) => !itemId || t.itemId === itemId).flatMap((t) => { const v = c === 'transferMechanism' ? translate('pt-BR', `field.inventory.mechanism.${t.mechanism}`) : t.contractRef; return v ? [itemId ? v : `${t.country}: ${v}`] : []; });
}
@Injectable()
export class LookupService {
  constructor(@Inject(Db) private readonly db: Db, @Inject(InventoryReader) private readonly reader: InventoryReader) {}

  async search(scope: Scope, dim: LookupDimension, itemId: number | undefined, page: number, size: number) {
    const def = LOOKUP[dim], only: Having = { field: dim, itemId }, legitId = dim === 'legalBases' && itemId ? (await this.db.client.optionItem.findUnique({ where: { marker: 'legitimateInterest' }, select: { id: true } }))?.id : undefined;
    const [values, total, summaries, rows, sensitive] = await Promise.all([
      this.reader.items(scope, [dim]), this.reader.count(scope, only), this.reader.items(scope, def.summaries, only),
      this.reader.load(scope, this.where(only), this.db.client, { fields: fieldsOf(def.columns), skip: (page - 1) * size, take: size }),
      legitId === itemId && itemId ? this.reader.count(scope, only, { field: 'sensitiveData' }) : 0,
    ]);
    const chosen = itemId ? values[dim]!.find((v) => v.id === itemId) : undefined;
    return {
      dimension: dim, item: chosen ? { id: chosen.id, name: chosen.name } : null, values: values[dim]!, total,
      summaries: def.summaries.map((field) => ({ field, items: summaries[field]! })), columns: def.columns, sensitiveWithLegitimateInterest: sensitive,
      rows: rows.map((a) => ({ id: a.id, department: a.departmentName, process: a.processName, name: a.name, cells: Object.fromEntries(def.columns.map((c) => [c, cell(a, c, itemId)])) })),
    };
  }
  private where(h: Having) { return { options: { some: { field: h.field, ...(h.itemId ? { itemId: h.itemId } : {}) } } }; }
  async table(scope: Scope, dim: LookupDimension, itemId?: number): Promise<{ columns: LookupColumn[]; rows: string[][]; item: string | null }> {
    const { columns } = LOOKUP[dim], hit = await this.reader.load(scope, this.where({ field: dim, itemId }), this.db.client, { fields: [dim, ...fieldsOf(columns)] });
    return { columns, item: itemId ? (hit[0]?.options[dim].find((i) => i.id === itemId)?.name ?? null) : null, rows: hit.map((a) => [a.departmentName, a.processName, a.name, ...columns.map((c) => cell(a, c, itemId).join('; ') || '—')]) };
  }
}
