import { Inject, Injectable } from '@nestjs/common';
import { type CustomValues, FIELDS, fold, type FieldModule, type FormConfig, type ListKey, type OptionInput, toDay } from '@csd/shared';
import type { AuditInput } from '../core/audit.js';
import { ctx } from '../core/context.js';
import { Db, LOCKS, lock, type Tx } from '../core/db.js';
import { invalid } from '../core/errors.js';

type Log = (e: AuditInput) => void;
export interface ItemRef { id: number; name: string }

@Injectable()
export class OptionsService {
  constructor(@Inject(Db) private readonly db: Db) {}

  /** Campos, campos adicionais e nomes das etapas, como estão configurados agora. */
  async formConfig(module: FieldModule, tx: Tx = this.db.client): Promise<FormConfig & { steps: string[] | null }> {
    const [rows, custom, steps] = await Promise.all([
      tx.fieldConfig.findMany({ where: { module } }), tx.customField.findMany({ where: { module }, orderBy: { id: 'asc' } }), tx.stepLabel.findUnique({ where: { module } }),
    ]);
    const fields = Object.fromEntries(FIELDS[module].map((d) => {
      const r = rows.find((x) => x.field === d.key);
      return [d.key, { visible: d.locked || (r?.visible ?? true), required: d.locked ? d.required : (r?.required ?? d.required), label: r?.label ?? null, help: r?.help ?? null }];
    }));
    return { fields, custom: custom.map((c) => ({ id: c.id, module, step: c.step, name: c.name, type: c.type as 'TEXT', required: c.required, active: c.active })), steps: steps?.names ?? null };
  }

  /**
   * Converte ids e textos em itens da lista. Texto novo entra como sugestão, a aprovar pelo administrador.
   * Item inativo ou sugerido só é aceito se já estava no registro.
   */
  async resolve(tx: Tx, log: Log, listKey: string, field: string, inputs: OptionInput[], currentIds: number[], allowNew = true): Promise<number[]> {
    const ids: number[] = [], bad = (code: string) => invalid([{ field, code }]);
    const wanted = inputs.flatMap((x) => ('id' in x ? [x.id] : []));
    const known = new Map((wanted.length ? await tx.optionItem.findMany({ where: { id: { in: wanted }, listKey } }) : []).map((i) => [i.id, i]));
    for (const x of inputs) {
      if ('id' in x) {
        const i = known.get(x.id);
        if (!i) throw bad('INVALID');
        if ((!i.active || i.status !== 'OFFICIAL') && !currentIds.includes(i.id)) throw bad('INACTIVE');
        ids.push(i.id); continue;
      }
      const nameKey = fold(x.text);
      if (!nameKey) throw bad('INVALID');
      let i = await tx.optionItem.findUnique({ where: { listKey_nameKey: { listKey, nameKey } } });
      if (i && !i.active && !currentIds.includes(i.id)) throw bad('INACTIVE');
      if (!i) {
        if (!allowNew) throw bad('INVALID');
        await lock(tx, LOCKS.options);
        i = await tx.optionItem.findUnique({ where: { listKey_nameKey: { listKey, nameKey } } })
          ?? await tx.optionItem.create({ data: { listKey, name: x.text, nameKey, status: 'SUGGESTED', createdBy: ctx()?.session?.userId ?? null } });
        log({ module: 'admin', action: 'option_suggested', entityType: 'option_item', entityId: i.id, after: { listKey, name: i.name } });
      }
      ids.push(i.id);
    }
    return [...new Set(ids)];
  }

  async saveCustom(tx: Tx, module: FieldModule, entityType: string, entityId: number, values: CustomValues, cfg: FormConfig): Promise<void> {
    const active = cfg.custom.filter((c) => c.active && c.module === module);
    if (Object.keys(values).some((k) => !active.some((c) => String(c.id) === k))) throw invalid([{ field: 'custom', code: 'INVALID' }]);
    // Campo desativado mantém o valor antigo.
    const old = await tx.customValue.findMany({ where: { entityType, entityId, fieldId: { in: active.map((c) => c.id) } } });
    await tx.customValue.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
    const rows: { fieldId: number; entityType: string; entityId: number; text?: string; itemId?: number }[] = [];
    for (const c of active) {
      const v = values[String(c.id)];
      if (v === undefined) continue;
      if (c.type === 'TEXT') { if (typeof v !== 'string') throw invalid([{ field: `custom:${c.id}`, code: 'INVALID' }]); if (v) rows.push({ fieldId: c.id, entityType, entityId, text: v }); continue; }
      if (typeof v === 'string' || (c.type === 'SINGLE' && v.length > 1)) throw invalid([{ field: `custom:${c.id}`, code: 'INVALID' }]);
      const ids = await this.resolve(tx, () => undefined, `custom:${c.id}`, `custom:${c.id}`, v, old.flatMap((o) => o.itemId ?? []), false);
      rows.push(...ids.map((itemId) => ({ fieldId: c.id, entityType, entityId, itemId })));
    }
    if (rows.length) await tx.customValue.createMany({ data: rows });
  }
  async customOf(entityType: string, ids: number[], tx: Tx = this.db.client): Promise<Map<number, { fieldId: number; text: string | null; item: ItemRef | null }[]>> {
    const rows = await tx.customValue.findMany({ where: { entityType, entityId: { in: ids } }, include: { item: { select: { id: true, name: true } } }, orderBy: { id: 'asc' } });
    const m = new Map<number, { fieldId: number; text: string | null; item: ItemRef | null }[]>();
    for (const r of rows) m.set(r.entityId, [...(m.get(r.entityId) ?? []), { fieldId: r.fieldId, text: r.text, item: r.item }]);
    return m;
  }

  /** Itens que aparecem nos formulários: oficiais e ativos. */
  async lists(keys: readonly string[]) {
    const items = await this.db.client.optionItem.findMany({ where: { listKey: { in: [...keys] }, active: true, status: 'OFFICIAL' }, orderBy: [{ position: 'asc' }, { id: 'asc' }] });
    const out: Record<string, unknown[]> = Object.fromEntries(keys.map((k) => [k, []]));
    for (const i of items) out[i.listKey]!.push({ id: i.id, name: i.name, description: i.description, descriptionSensitive: i.descriptionSensitive, appliesCommon: i.appliesCommon, appliesSensitive: i.appliesSensitive, marker: i.marker, recognition: i.recognition, recognizedOn: i.recognizedOn ? toDay(i.recognizedOn) : null });
    return out;
  }
  async form(module: FieldModule) {
    const config = await this.formConfig(module);
    const keys = [...new Set(FIELDS[module].flatMap((f) => (f.list ? [f.list] : [])))] as ListKey[];
    return { config, lists: await this.lists([...keys, ...config.custom.filter((c) => c.active && c.type !== 'TEXT').map((c) => `custom:${c.id}`)]) };
  }
}
