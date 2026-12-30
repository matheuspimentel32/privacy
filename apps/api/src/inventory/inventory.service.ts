import { Inject, Injectable } from '@nestjs/common';
import { ACTIVITY_OPTION_FIELDS, type ActivityInput, activityMissing, type ActivityOptionField, fold, listOfField, type OptionInput, type TransferInput, transferMissing, type TransferRow } from '@csd/shared';
import { OptionsService } from '../admin/options.service.js';
import { inScope } from '../auth/access.js';
import { type AuditInput, diff } from '../core/audit.js';
import { actor } from '../core/context.js';
import { Db, mustChange, type Tx } from '../core/db.js';
import { AppError, invalid, notFound, refuse } from '../core/errors.js';
import { DpiaLink, shownStatus } from '../dpia/link.js';
import { InventoryReader, needsReview, TRANSFER_PENDING, WITHOUT_DPIA, type ActivityRecord } from './reader.js';

type Log = (e: AuditInput) => void;
/** `dpiaId`: rascunho de DPIA criado por esta gravação. */
type Saved = { id: number; dpiaId: number | null };
export const upper = (s: string): string => s.replace(/\s+/g, ' ').trim().toLocaleUpperCase('pt-BR');
export const people = async (tx: Tx, ids: (number | null)[]): Promise<Map<number, string>> => {
  const l = [...new Set(ids.filter((x): x is number => x !== null))];
  return new Map((l.length ? await tx.appUser.findMany({ where: { id: { in: l } }, select: { id: true, name: true } }) : []).map((u) => [u.id, u.name ?? `#${u.id}`]));
};
/** Resumo do registro para a trilha. Descrição só aparece como "mudou". */
export const activityAudit = (a: ActivityRecord): Record<string, unknown> => ({
  name: a.name, description: a.description, department: a.departmentName, process: a.processName, noPersonalData: a.noPersonalData, role: a.role, essential: a.essential, disposal: a.disposal,
  encryption: a.encryption, dpiaNeed: a.dpiaNeed, status: a.status, ...Object.fromEntries(ACTIVITY_OPTION_FIELDS.map((f) => [f, a.options[f].map((i) => i.name)])),
  // O contrato e a explicação são texto livre: ficam fora, e a trilha registra só que mudaram.
  transfers: a.transfers.map((x) => `${x.country}: ${x.mechanism}`), contractRef: a.transfers.map((x) => x.contractRef).filter(Boolean).join('\n'), explanation: a.transfers.map((x) => x.explanation).filter(Boolean).join('\n'),
});

@Injectable()
export class InventoryService {
  constructor(@Inject(Db) private readonly db: Db, @Inject(OptionsService) private readonly options: OptionsService, @Inject(InventoryReader) private readonly reader: InventoryReader, @Inject(DpiaLink) private readonly dpias: DpiaLink) {}

  async tree(q: string, status?: string) {
    const { access } = actor(), scope = access.view.inventory, noDpia = status === 'noDpia', transfer = status === 'transfer';
    // A situação do DPIA só aparece para quem consulta DPIAs.
    if (noDpia && !access.levels.dpia) throw notFound();
    const [list, deps, procs] = await Promise.all([
      this.reader.lines(scope, noDpia ? WITHOUT_DPIA : transfer ? TRANSFER_PENDING : undefined),
      this.db.client.department.findMany({ where: scope === 'all' ? {} : { id: { in: scope } }, orderBy: { name: 'asc' } }),
      this.db.client.process.groupBy({ by: ['departmentId'], _count: true }),
    ]);
    const k = fold(q), matches = new Map([...new Set(list.map((a) => a.processName))].map((n) => [n, fold(n).includes(k)])), count = new Map(procs.map((p) => [p.departmentId, p._count])), pending = new Map<number, number>();
    for (const a of list) if (needsReview(a)) pending.set(a.departmentId, (pending.get(a.departmentId) ?? 0) + 1);
    const hit = list.filter((a) => (!status || noDpia || transfer || (status === 'pending' ? needsReview(a) : a.displayStatus === status)) && (!k || matches.get(a.processName) || fold(a.name).includes(k)));
    const nature = await this.reader.nature(hit.map((a) => a.id), 5), tree = new Map<number, Map<number, { id: number; name: string; activities: unknown[] }>>();
    for (const a of hit) {
      const own = tree.get(a.departmentId) ?? new Map<number, { id: number; name: string; activities: unknown[] }>(), p = own.get(a.processId) ?? { id: a.processId, name: a.processName, activities: [] }, n = nature.get(a.id);
      tree.set(a.departmentId, own); own.set(a.processId, p);
      p.activities.push({ id: a.id, name: a.name, status: a.displayStatus, reviewedAt: a.reviewedAt, expiresInDays: a.expiresInDays, nature: n?.shown ?? [], more: Math.max(0, (n?.total ?? 0) - 5) });
    }
    return {
      departments: deps.map((d) => ({ id: d.id, name: d.name, processCount: count.get(d.id) ?? 0, pending: pending.get(d.id) ?? 0, processes: [...(tree.get(d.id)?.values() ?? [])] })).filter((d) => (!k && !status) || d.processes.length),
    };
  }
  /** Departamentos e processos em que a pessoa pode cadastrar. */
  async places() {
    const s = actor().access.edit.inventory;
    return this.db.client.department.findMany({ where: s === 'all' ? {} : { id: { in: s } }, orderBy: { name: 'asc' }, select: { id: true, name: true, processes: { select: { id: true, name: true }, orderBy: { name: 'asc' } } } });
  }
  async find(id: number, tx: Tx = this.db.client): Promise<ActivityRecord> {
    const [a] = await this.reader.load(actor().access.view.inventory, { id }, tx);
    if (!a) throw notFound();
    return a;
  }
  async detail(id: number) {
    const a = await this.find(id), { access, userId } = actor(), tx = this.db.client;
    const [custom, history, dpia] = await Promise.all([this.options.customOf('activity', [id]), tx.activityReview.findMany({ where: { activityId: id }, orderBy: { id: 'asc' } }), this.dpias.live(tx, id)]);
    const names = await people(tx, history.map((h) => h.actorId)), waiting = a.status === 'PENDING' || a.displayStatus === 'EXPIRED';
    return {
      ...a, custom: custom.get(id) ?? [], dpia: dpia && inScope(access.view.dpia, a.departmentId) ? { id: dpia.id, status: shownStatus(dpia.status, dpia.decisions[0]?.reassessOn) } : null, dpiaDraft: dpia?.status === 'DRAFT',
      history: history.map((h) => ({ kind: h.decision, note: h.note, at: h.createdAt, byId: h.actorId, by: h.actorId ? (names.get(h.actorId) ?? null) : null })),
      can: { edit: inScope(access.edit.inventory, a.departmentId), review: access.caps.reviewInventory && waiting && a.editedBy !== userId, selfEdited: access.caps.reviewInventory && waiting && a.editedBy === userId, export: access.caps.export, dossier: access.caps.export && inScope(access.view.dpia, a.departmentId) },
    };
  }

  async create(d: ActivityInput, key?: string): Promise<Saved> {
    return this.db.once(key, actor().userId, async (tx, log) => {
      if (!inScope(actor().access.edit.inventory, d.departmentId) || !(await tx.department.findUnique({ where: { id: d.departmentId } }))) throw invalid([{ field: 'departmentId', code: 'INVALID' }]);
      const processId = await this.process(tx, log, d);
      return this.write(tx, log, null, processId, d, 'SUBMITTED');
    });
  }
  async process(tx: Tx, log: Log, d: Pick<ActivityInput, 'departmentId' | 'process'>): Promise<number> {
    if ('id' in d.process) {
      const p = await tx.process.findUnique({ where: { id: d.process.id } });
      if (p?.departmentId !== d.departmentId) throw invalid([{ field: 'process', code: 'INVALID' }]);
      return p.id;
    }
    const name = upper(d.process.name), nameKey = fold(name);
    const found = await tx.process.findUnique({ where: { departmentId_nameKey: { departmentId: d.departmentId, nameKey } } });
    if (found) return found.id;
    // Vale na hora para o registro. Se quem criou não administra, fica como sugestão até o administrador aprovar ou mesclar.
    const status = actor().access.levels.admin === 2 ? 'OFFICIAL' : 'SUGGESTED';
    const p = await tx.process.create({ data: { departmentId: d.departmentId, name, nameKey, status, updatedBy: actor().userId } });
    log({ module: 'inventory', action: 'process_created', entityType: 'process', entityId: p.id, after: { name, departmentId: d.departmentId, status } });
    return p.id;
  }
  async update(id: number, d: ActivityInput): Promise<Saved> {
    return this.db.tx(async (tx, log) => {
      const { access, userId } = actor(), a = await this.find(id, tx);
      if (!inScope(access.edit.inventory, a.departmentId)) throw notFound();
      if (!('id' in d.process) || d.process.id !== a.processId) throw invalid([{ field: 'process', code: 'INVALID' }]);
      if (d.version === undefined) throw invalid([{ field: 'version', code: 'REQUIRED' }]);
      if (d.departmentId !== a.departmentId) {
        // Trocar o dono move o processo inteiro.
        if (!inScope(access.edit.inventory, d.departmentId) || !(await tx.department.findUnique({ where: { id: d.departmentId } }))) throw invalid([{ field: 'departmentId', code: 'INVALID' }]);
        await tx.process.update({ where: { id: a.processId }, data: { departmentId: d.departmentId, version: { increment: 1 }, updatedBy: userId } });
        log({ module: 'inventory', action: 'process_moved', entityType: 'process', entityId: a.processId, before: { departmentId: a.departmentId }, after: { departmentId: d.departmentId }, severity: 4 });
      }
      return this.write(tx, log, a, a.processId, d, 'SUBMITTED');
    });
  }

  /** Grava a ficha e devolve para "Pendente de revisão". Usado também pela importação. */
  async write(tx: Tx, log: Log, current: ActivityRecord | null, processId: number, d: ActivityInput, event: 'SUBMITTED' | 'IMPORTED'): Promise<Saved> {
    const { userId } = actor(), cfg = await this.options.formConfig('inventory', tx);
    const has = d.options.personalData.length + d.options.sensitiveData.length > 0;
    const essential = has ? d.essential : null, keep = has && essential === false;
    const input: ActivityInput = { ...d, name: upper(d.name), essential, options: { ...d.options, ...(keep ? {} : { nonEssentialData: [], nonEssentialReasons: [] }) } };
    const missing = activityMissing(input, cfg);
    if (missing.length) throw invalid(missing.map((m) => ({ field: m.field, code: m.code })));
    if (input.options.retention.length > 1) throw invalid([{ field: 'retention', code: 'INVALID' }]);

    const rows: { field: ActivityOptionField; itemId: number; position: number }[] = [], chosen: Partial<Record<ActivityOptionField, number[]>> = {};
    for (const f of ACTIVITY_OPTION_FIELDS) {
      if (f === 'nonEssentialData') continue;
      const ids = await this.options.resolve(tx, log, listOfField('inventory', f)!, f, input.options[f], current?.options[f].map((i) => i.id) ?? []);
      chosen[f] = ids; rows.push(...ids.map((itemId, position) => ({ field: f, itemId, position })));
    }
    if (chosen.sharing!.length > 1 && (await tx.optionItem.count({ where: { id: { in: chosen.sharing! }, marker: 'noSharing' } }))) throw invalid([{ field: 'sharing', code: 'EXCLUSIVE' }]);
    rows.push(...(await this.nonEssential(tx, input.options.nonEssentialData, [...chosen.personalData!, ...chosen.sensitiveData!])).map((itemId, position) => ({ field: 'nonEssentialData' as const, itemId, position })));

    const transfers = await this.transfers(tx, input.transfers, !has && input.noPersonalData ? [] : chosen.locations!);
    const data = {
      processId, name: input.name, nameKey: fold(input.name), description: input.description, noPersonalData: !has && input.noPersonalData, role: input.role, essential, disposal: input.disposal,
      encryption: input.encryption, dpiaNeed: input.dpiaNeed, status: 'PENDING', editedBy: userId, editedAt: new Date(),
    };
    let id: number;
    if (current) {
      id = current.id;
      mustChange(await tx.activity.updateMany({ where: { id, version: input.version ?? current.version }, data: { ...data, version: { increment: 1 } } }));
      await tx.activityOption.deleteMany({ where: { activityId: id } }); await tx.activityTransfer.deleteMany({ where: { activityId: id } });
    } else id = (await tx.activity.create({ data: { ...data, createdBy: userId } })).id;
    if (rows.length) await tx.activityOption.createMany({ data: rows.map((r) => ({ ...r, activityId: id })) });
    if (transfers.length) await tx.activityTransfer.createMany({ data: transfers.map((r) => ({ ...r, activityId: id })) });
    await this.options.saveCustom(tx, 'inventory', 'activity', id, input.custom, cfg);
    await tx.activityReview.create({ data: { activityId: id, decision: event, actorId: userId, note: current ? 'UPDATED' : 'CREATED' } });
    const [after] = await this.reader.load('all', { id }, tx);
    log({ module: 'inventory', action: current ? 'activity_updated' : 'activity_created', entityType: 'activity', entityId: id, ...diff(current ? activityAudit(current) : null, activityAudit(after!)), ...(event === 'IMPORTED' ? { reason: 'csv' } : {}) });
    return { id, dpiaId: await this.dpias.saved(tx, log, after!, input.dpiaCancelReason) };
  }
  /** Garantia de cada país fora do Brasil, conferida com o cadastro de agora. */
  private async transfers(tx: Tx, inputs: TransferInput[], locations: number[]) {
    const countries = (await tx.optionItem.findMany({ where: { id: { in: locations } }, select: { id: true, nameKey: true, marker: true, recognition: true } })).filter((i) => i.marker !== 'brazil'), rows = new Map<string, TransferRow>();
    for (const { country: c, ...r } of inputs) {
      const i = countries.find((x) => ('id' in c ? x.id === c.id : x.nameKey === fold(c.text)));
      if (!i || rows.has(`i${i.id}`)) throw invalid([{ field: 'transfers', code: 'INVALID' }]);
      // A explicação só vale para "Outra hipótese".
      rows.set(`i${i.id}`, { ...r, explanation: r.mechanism === 'OTHER' ? r.explanation : '' });
    }
    const missing = transferMissing(countries.map((i) => ({ key: `i${i.id}`, recognized: i.recognition !== '' })), rows);
    if (missing.length) throw invalid(missing.map((m) => ({ field: m.field, code: m.code })));
    return countries.map((i) => { const r = rows.get(`i${i.id}`)!; return { itemId: i.id, ...r, mechanism: r.mechanism! }; });
  }
  /** Dados não essenciais precisam estar entre os dados marcados na atividade. */
  private async nonEssential(tx: Tx, inputs: OptionInput[], chosen: number[]): Promise<number[]> {
    if (!inputs.length) return [];
    const items = await tx.optionItem.findMany({ where: { id: { in: chosen } }, select: { id: true, nameKey: true } });
    return [...new Set(inputs.map((x) => {
      const i = items.find((y) => ('id' in x ? y.id === x.id : y.nameKey === fold(x.text)));
      if (!i) throw invalid([{ field: 'nonEssentialData', code: 'INVALID' }]);
      return i.id;
    }))];
  }

  async review(id: number, d: { action: 'confirm' | 'return'; note: string; version: number }): Promise<{ id: number }> {
    const { userId } = actor(), a = await this.find(id);
    if (a.editedBy === userId) {
      await this.db.log({ module: 'inventory', action: 'activity_reviewed', entityType: 'activity', entityId: id, result: 'denied', reason: 'self_review', severity: 6 });
      throw refuse('SELF_REVIEW');
    }
    if (a.status !== 'PENDING' && a.displayStatus !== 'EXPIRED') throw new AppError('CONFLICT', 409);
    const ok = d.action === 'confirm';
    if (!ok && !d.note) throw invalid([{ field: 'note', code: 'REQUIRED' }]);
    return this.db.tx(async (tx, log) => {
      // A condição sobre editedBy fecha a corrida com uma edição simultânea.
      mustChange(await tx.activity.updateMany({ where: { id, version: d.version, status: a.status, OR: [{ editedBy: null }, { editedBy: { not: userId } }] }, data: { status: ok ? 'REVIEWED' : 'RETURNED', ...(ok ? { reviewedAt: new Date() } : {}), version: { increment: 1 } } }));
      await tx.activityReview.create({ data: { activityId: id, decision: ok ? 'CONFIRMED' : 'RETURNED', note: d.note, actorId: userId } });
      log({ module: 'inventory', action: ok ? 'activity_reviewed' : 'activity_returned', entityType: 'activity', entityId: id, before: { status: a.displayStatus }, after: { status: ok ? 'REVIEWED' : 'RETURNED' }, severity: 4 });
      return { id };
    });
  }
}
