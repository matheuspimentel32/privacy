import { Inject, Injectable } from '@nestjs/common';
import { type customFieldInput, type customFieldUpdate, DEFAULT_MATRIX, type fieldConfigInput, type FieldModule, FIELDS, fold, formatDay, fromDay, isDay, LIST_KEYS, type ListKey, MARKERS, type Marker, type matrixInput, type OptionItemInput, type optionItemUpdate, STEP_COUNT, toDay, translate } from '@csd/shared';
import type { z } from 'zod';
import { diff } from '../core/audit.js';
import { actor } from '../core/context.js';
import { canonical, sha256 } from '../core/crypto.js';
import { Db, LOCKS, lock, mustChange, type Prisma, type Tx } from '../core/db.js';
import { AppError, conflict, invalid, notFound, refuse } from '../core/errors.js';
import { readCsv, type RowError, rowReader } from '../inventory/import.service.js';
import { upper } from '../inventory/inventory.service.js';

const SENSITIVE_LISTS: string[] = ['legalBases', 'sensitiveData'];
const usage = { _count: { select: { activityOptions: true, dpiaOptions: true, customValues: true, requestLinks: true, requestNatures: true, requestChannels: true } } } as const;
const used = (i: { _count: Record<string, number> }): number => Object.values(i._count).reduce((a, b) => a + b, 0);
export const LIST_COLUMNS = ['Lista', 'Nome', 'Explicação', 'Explicação para dado sensível', 'Ativo', 'Dados comuns', 'Dados sensíveis', 'Marcador', 'Reconhecido pela ANPD (norma)', 'Data da norma'];
export const ORG_COLUMNS = ['Departamento', 'Processo'];
/** O item como a tela e a planilha informam: a data da norma em texto. */
const flat = (i: { recognizedOn: Date | null }): string => (i.recognizedOn ? toDay(i.recognizedOn) : '');
const stored = ({ recognizedOn, ...d }: OptionItemInput) => ({ ...d, recognizedOn: recognizedOn ? fromDay(recognizedOn) : null });
const listLabel = (k: ListKey): string => translate('pt-BR', `list.${k}`);
/** Nome usado nas planilhas antes de o texto seguir a LGPD. */
const OLD_LABELS: Record<string, ListKey> = { 'dados sensiveis': 'sensitiveData' };
const markerLabel = (m: Marker): string => translate('pt-BR', `marker.${m}`);

@Injectable()
export class CatalogService {
  constructor(@Inject(Db) private readonly db: Db) {}

  /* ---------- Listas ---------- */
  private async listExists(key: string, tx: Tx = this.db.client): Promise<void> { if (!(await tx.optionList.findUnique({ where: { key } }))) throw notFound(); }
  async overview() {
    const [lists, counts, fields] = await Promise.all([this.db.client.optionList.findMany(), this.db.client.optionItem.groupBy({ by: ['listKey', 'status'], _count: true }), this.db.client.customField.findMany()]);
    const n = (k: string, s: string) => counts.find((c) => c.listKey === k && c.status === s)?._count ?? 0;
    return lists.map((l) => ({ key: l.key, name: fields.find((f) => `custom:${f.id}` === l.key)?.name ?? null, items: n(l.key, 'OFFICIAL'), suggested: n(l.key, 'SUGGESTED') }))
      .sort((a, b) => (LIST_KEYS as readonly string[]).indexOf(a.key) - (LIST_KEYS as readonly string[]).indexOf(b.key));
  }
  async items(key: string) {
    await this.listExists(key);
    const rows = await this.db.client.optionItem.findMany({ where: { listKey: key, status: 'OFFICIAL' }, orderBy: [{ position: 'asc' }, { id: 'asc' }], include: usage });
    return rows.map((i) => ({ id: i.id, name: i.name, description: i.description, descriptionSensitive: i.descriptionSensitive, active: i.active, appliesCommon: i.appliesCommon, appliesSensitive: i.appliesSensitive, marker: i.marker, recognition: i.recognition, recognizedOn: flat(i), version: i.version, used: used(i) }));
  }
  private normalize(key: string, raw: OptionItemInput): OptionItemInput {
    // Só país é reconhecido pela ANPD, e sempre com a norma e a data.
    const d = key === 'locations' ? raw : { ...raw, recognition: '', recognizedOn: '' };
    if (!d.recognition !== !d.recognizedOn) throw invalid([{ field: d.recognition ? 'recognizedOn' : 'recognition', code: 'REQUIRED' }]);
    if (d.recognition && d.marker === 'brazil') throw invalid([{ field: 'recognition', code: 'INVALID' }]);
    if (d.marker && MARKERS[d.marker] !== key) throw invalid([{ field: 'marker', code: 'INVALID' }]);
    if (key !== 'legalBases') return { ...d, appliesCommon: false, appliesSensitive: false, descriptionSensitive: '' };
    if (!d.appliesCommon && !d.appliesSensitive) throw invalid([{ field: 'appliesCommon', code: 'REQUIRED' }]);
    return d;
  }
  /** Um item por marcador: ao marcar outro, o anterior perde a marca. */
  private async freeMarker(tx: Tx, marker: string | null, keep: number): Promise<void> {
    if (marker) await tx.optionItem.updateMany({ where: { marker, id: { not: keep } }, data: { marker: null, version: { increment: 1 } } });
  }
  async addItem(key: string, raw: OptionItemInput): Promise<{ id: number }> {
    const d = this.normalize(key, raw);
    return this.db.tx(async (tx, log) => {
      await this.listExists(key, tx); await lock(tx, LOCKS.options);
      const nameKey = fold(d.name), found = await tx.optionItem.findUnique({ where: { listKey_nameKey: { listKey: key, nameKey } } });
      if (found?.status === 'OFFICIAL') throw new AppError('DUPLICATE', 409);
      await this.freeMarker(tx, d.marker, found?.id ?? 0);
      const position = ((await tx.optionItem.aggregate({ where: { listKey: key }, _max: { position: true } }))._max.position ?? 0) + 1;
      const data = { ...stored(d), nameKey, status: 'OFFICIAL', position, updatedBy: actor().userId };
      const i = found ? await tx.optionItem.update({ where: { id: found.id }, data: { ...data, version: { increment: 1 } } }) : await tx.optionItem.create({ data: { ...data, listKey: key, createdBy: actor().userId } });
      log({ module: 'admin', action: 'option_created', entityType: 'option_item', entityId: i.id, ...diff(null, { listKey: key, ...d }), severity: 4 });
      return { id: i.id };
    });
  }
  /** Renomear vale para todos os registros, porque eles apontam para o id. */
  async updateItem(id: number, raw: z.output<typeof optionItemUpdate>): Promise<{ id: number }> {
    const { version, confirm, ...rest } = raw;
    return this.db.tx(async (tx, log) => {
      const cur = await tx.optionItem.findUnique({ where: { id } });
      if (!cur) throw notFound();
      const d = this.normalize(cur.listKey, rest), before = { name: cur.name, description: cur.description, descriptionSensitive: cur.descriptionSensitive, active: cur.active, appliesCommon: cur.appliesCommon, appliesSensitive: cur.appliesSensitive, marker: cur.marker, recognition: cur.recognition, recognizedOn: flat(cur) };
      const matters = SENSITIVE_LISTS.includes(cur.listKey) && (['name', 'active', 'appliesCommon', 'appliesSensitive'] as const).some((k) => before[k] !== d[k]);
      if (matters && !confirm) throw refuse('CONFIRM_REQUIRED');
      await lock(tx, LOCKS.options); await this.freeMarker(tx, d.marker, id);
      mustChange(await tx.optionItem.updateMany({ where: { id, version }, data: { ...stored(d), nameKey: fold(d.name), updatedBy: actor().userId, version: { increment: 1 } } }));
      log({ module: 'admin', action: before.name !== d.name ? 'option_renamed' : 'option_updated', entityType: 'option_item', entityId: id, ...diff(before, d), severity: matters || before.recognition !== d.recognition ? 6 : 4 });
      return { id };
    });
  }
  async removeItem(id: number): Promise<void> {
    await this.db.tx(async (tx, log) => {
      await lock(tx, LOCKS.options);
      const i = await tx.optionItem.findUnique({ where: { id }, include: usage });
      if (!i) throw notFound();
      if (used(i)) throw refuse('ITEM_IN_USE');
      await tx.optionItem.delete({ where: { id } });
      log({ module: 'admin', action: 'option_deleted', entityType: 'option_item', entityId: id, before: { listKey: i.listKey, name: i.name }, severity: 5 });
    });
  }
  async reorder(key: string, ids: number[]): Promise<void> {
    await this.db.tx(async (tx, log) => {
      await lock(tx, LOCKS.options);
      const all = await tx.optionItem.findMany({ where: { listKey: key, status: 'OFFICIAL' }, select: { id: true } });
      if (all.length !== ids.length || new Set(ids).size !== ids.length || all.some((x) => !ids.includes(x.id))) throw conflict();
      await tx.$executeRaw`UPDATE option_item AS o SET position = x.pos FROM unnest(${ids}::int[]) WITH ORDINALITY AS x(id, pos) WHERE o.id = x.id`;
      log({ module: 'admin', action: 'options_reordered', entityType: 'option_list', entityId: key });
    });
  }

  /* ---------- Sugestões ---------- */
  async suggestions() {
    const rows = await this.db.client.optionItem.findMany({ where: { status: 'SUGGESTED' }, orderBy: { id: 'asc' }, include: usage });
    return rows.map((i) => ({ id: i.id, listKey: i.listKey, name: i.name, used: used(i), version: i.version, createdAt: i.createdAt }));
  }
  async approve(ids: number[]): Promise<{ approved: number }> {
    return this.db.tx(async (tx, log) => {
      await lock(tx, LOCKS.options);
      const rows = await tx.optionItem.findMany({ where: { id: { in: ids }, status: 'SUGGESTED' }, orderBy: { id: 'asc' } });
      if (rows.some((r) => r.listKey === 'legalBases')) throw refuse('BASIS_NEEDS_EDIT');
      for (const r of rows) {
        const position = ((await tx.optionItem.aggregate({ where: { listKey: r.listKey }, _max: { position: true } }))._max.position ?? 0) + 1;
        await tx.optionItem.update({ where: { id: r.id }, data: { status: 'OFFICIAL', position, updatedBy: actor().userId, version: { increment: 1 } } });
        log({ module: 'admin', action: 'option_approved', entityType: 'option_item', entityId: r.id, after: { listKey: r.listKey, name: r.name }, severity: 4 });
      }
      return { approved: rows.length };
    });
  }
  /** Troca a sugestão por um item oficial em todos os registros e a remove. */
  async merge(id: number, targetId: number): Promise<void> {
    await this.db.tx(async (tx, log) => {
      await lock(tx, LOCKS.options);
      const [from, to] = await Promise.all([tx.optionItem.findUnique({ where: { id } }), tx.optionItem.findUnique({ where: { id: targetId } })]);
      if (from?.status !== 'SUGGESTED' || to?.status !== 'OFFICIAL' || from.listKey !== to.listKey) throw invalid([{ field: 'targetId', code: 'INVALID' }]);
      await tx.$executeRaw`DELETE FROM activity_option a USING activity_option b WHERE a.item_id = ${id} AND b.item_id = ${targetId} AND a.activity_id = b.activity_id AND a.field = b.field`;
      await tx.$executeRaw`DELETE FROM dpia_option a USING dpia_option b WHERE a.item_id = ${id} AND b.item_id = ${targetId} AND a.dpia_id = b.dpia_id AND a.field = b.field`;
      await tx.$executeRaw`DELETE FROM activity_transfer a USING activity_transfer b WHERE a.item_id = ${id} AND b.item_id = ${targetId} AND a.activity_id = b.activity_id`;
      await tx.activityTransfer.updateMany({ where: { itemId: id }, data: { itemId: targetId } });
      await tx.activityOption.updateMany({ where: { itemId: id }, data: { itemId: targetId } });
      await tx.dpiaOption.updateMany({ where: { itemId: id }, data: { itemId: targetId } });
      await tx.optionItem.delete({ where: { id } });
      log({ module: 'admin', action: 'option_merged', entityType: 'option_item', entityId: targetId, before: { name: from.name }, after: { name: to.name }, severity: 5 });
    });
  }

  /** Processos criados no inventário por quem não administra. */
  async processSuggestions() {
    const rows = await this.db.client.process.findMany({ where: { status: 'SUGGESTED' }, orderBy: { id: 'asc' }, include: { department: { select: { name: true } }, _count: { select: { activities: true } } } });
    return rows.map((p) => ({ id: p.id, name: p.name, departmentId: p.departmentId, departmentName: p.department.name, used: p._count.activities }));
  }
  async approveProcesses(ids: number[]): Promise<{ approved: number }> {
    return this.db.tx(async (tx, log) => {
      await tx.$queryRaw`SELECT id FROM process WHERE id = ANY(${ids}) ORDER BY id FOR UPDATE`;
      const rows = await tx.process.findMany({ where: { id: { in: ids }, status: 'SUGGESTED' }, orderBy: { id: 'asc' } });
      for (const p of rows) {
        await tx.process.update({ where: { id: p.id }, data: { status: 'OFFICIAL', updatedBy: actor().userId, version: { increment: 1 } } });
        log({ module: 'admin', action: 'process_approved', entityType: 'process', entityId: p.id, after: { name: p.name, departmentId: p.departmentId }, severity: 4 });
      }
      return { approved: rows.length };
    });
  }
  /** Passa as atividades para um processo oficial do mesmo departamento e remove a sugestão. */
  async mergeProcess(id: number, targetId: number): Promise<void> {
    await this.db.tx(async (tx, log) => {
      await tx.$queryRaw`SELECT id FROM process WHERE id IN (${id}, ${targetId}) ORDER BY id FOR UPDATE`;
      const [from, to] = await Promise.all([tx.process.findUnique({ where: { id }, include: { activities: { select: { nameKey: true } } } }), tx.process.findUnique({ where: { id: targetId } })]);
      if (from?.status !== 'SUGGESTED' || to?.status !== 'OFFICIAL' || from.departmentId !== to.departmentId) throw invalid([{ field: 'targetId', code: 'INVALID' }]);
      if (await tx.activity.count({ where: { processId: targetId, nameKey: { in: from.activities.map((a) => a.nameKey) } } })) throw refuse('PROCESS_MERGE_REPEATED');
      await tx.activity.updateMany({ where: { processId: id }, data: { processId: targetId } });
      await tx.process.delete({ where: { id } });
      log({ module: 'admin', action: 'process_merged', entityType: 'process', entityId: targetId, before: { name: from.name }, after: { name: to.name, activities: from.activities.length }, severity: 5 });
    });
  }

  /* ---------- Importação das listas ---------- */
  private async listPlan(raw: unknown, tx: Tx) {
    const { head, rows } = readCsv(raw, ['Lista', 'Nome']), existing = await tx.optionItem.findMany();
    const errors: RowError[] = [], seen = new Set<string>(), plans: { key: ListKey; cur: (typeof existing)[number] | null; d: OptionItemInput }[] = [];
    let unchanged = 0;
    rows.forEach((row, n) => {
      const line = n + 2, v = rowReader(head, row), bad = (code: string, field: string) => { errors.push({ line, code, field }); };
      const key = LIST_KEYS.find((k) => fold(listLabel(k)) === fold(v('Lista')) || k === v('Lista')) ?? OLD_LABELS[fold(v('Lista'))];
      if (!key) return bad(v('Lista') ? 'LIST_UNKNOWN' : 'REQUIRED', 'Lista');
      const name = v('Nome'), id = `${key}|${fold(name)}`;
      if (!name) return bad('REQUIRED', 'Nome');
      if (name.length > 120) return bad('TOO_LONG', 'Nome');
      if (seen.has(id)) return bad('ROW_REPEATED', 'Nome'); seen.add(id);
      const cur = existing.find((x) => x.listKey === key && x.nameKey === fold(name)) ?? null;
      const flag = (c: string, now: boolean): boolean | null => { const x = fold(v(c)); return !x ? now : x === 'sim' ? true : x === 'nao' ? false : null; };
      const active = flag('Ativo', cur?.active ?? true), common = flag('Dados comuns', cur?.appliesCommon ?? false), sensitive = flag('Dados sensíveis', cur?.appliesSensitive ?? false);
      if (active === null) return bad('INVALID', 'Ativo');
      if (common === null) return bad('INVALID', 'Dados comuns');
      if (sensitive === null) return bad('INVALID', 'Dados sensíveis');
      if (key === 'legalBases' && !common && !sensitive) return bad('BASIS_SCOPE', 'Dados comuns');
      const mk = v('Marcador'), marker = mk ? (Object.keys(MARKERS) as Marker[]).find((m) => fold(markerLabel(m)) === fold(mk) && MARKERS[m] === key) : ((cur?.marker ?? null) as Marker | null);
      if (marker === undefined) return bad('INVALID', 'Marcador');
      if (mk && seen.has(`marker|${marker}`)) return bad('MARKER_REPEATED', 'Marcador'); if (mk) seen.add(`marker|${marker}`);
      const recognition = v('Reconhecido pela ANPD (norma)') || (cur?.recognition ?? ''), at = v('Data da norma'), recognizedOn = at ? at.replace(/^(\d{2})\/(\d{2})\/(\d{4})$/, '$3-$2-$1') : cur ? flat(cur) : '';
      if (recognizedOn && !isDay(recognizedOn)) return bad('INVALID', 'Data da norma');
      if (!recognition !== !recognizedOn) return bad('REQUIRED', recognition ? 'Data da norma' : 'Reconhecido pela ANPD (norma)');
      if (recognition && (key !== 'locations' || marker === 'brazil')) return bad('INVALID', 'Reconhecido pela ANPD (norma)');
      if (recognition.length > 160) return bad('TOO_LONG', 'Reconhecido pela ANPD (norma)');
      const description = v('Explicação') || (cur?.description ?? ''), descriptionSensitive = key === 'legalBases' ? v('Explicação para dado sensível') || (cur?.descriptionSensitive ?? '') : '';
      if (description.length > 600 || descriptionSensitive.length > 600) return bad('TOO_LONG', 'Explicação');
      const d: OptionItemInput = { name, description, descriptionSensitive, active, appliesCommon: key === 'legalBases' && common, appliesSensitive: key === 'legalBases' && sensitive, marker, recognition, recognizedOn };
      if (cur && cur.status === 'OFFICIAL' && (Object.keys(d) as (keyof OptionItemInput)[]).every((k) => (k === 'recognizedOn' ? flat(cur) : cur[k]) === d[k])) { unchanged++; return; }
      plans.push({ key, cur, d });
    });
    const created = plans.filter((p) => !p.cur).length;
    const digest = sha256(canonical({ f: sha256(raw as Buffer), p: plans.map((p) => [p.key, p.d.name, p.cur?.version ?? null]), e: errors.length }));
    return { plans, preview: { digest, created, updated: plans.length - created, unchanged, errors, suggestions: [] } };
  }
  async previewLists(raw: unknown) { return (await this.listPlan(raw, this.db.client)).preview; }
  async importLists(raw: unknown, digest: string): Promise<{ imported: number }> {
    return this.db.tx(async (tx, log) => {
      await lock(tx, LOCKS.options);
      const { plans, preview } = await this.listPlan(raw, tx);
      if (preview.digest !== digest) throw new AppError('IMPORT_CHANGED', 409);
      const max = new Map((await tx.optionItem.groupBy({ by: ['listKey'], _max: { position: true } })).map((x) => [x.listKey, x._max.position ?? 0])), userId = actor().userId;
      for (const { key, cur, d } of plans) {
        await this.freeMarker(tx, d.marker, cur?.id ?? 0);
        const position = cur?.status === 'OFFICIAL' ? cur.position : (max.get(key) ?? 0) + 1; max.set(key, Math.max(position, max.get(key) ?? 0));
        const data = { ...stored(d), nameKey: fold(d.name), status: 'OFFICIAL', position, updatedBy: userId };
        const i = cur ? await tx.optionItem.update({ where: { id: cur.id }, data: { ...data, version: { increment: 1 } } }) : await tx.optionItem.create({ data: { ...data, listKey: key, createdBy: userId } });
        if (cur) log({ module: 'admin', action: 'option_updated', entityType: 'option_item', entityId: i.id, ...diff({ name: cur.name, active: cur.active, appliesCommon: cur.appliesCommon, appliesSensitive: cur.appliesSensitive, marker: cur.marker, recognition: cur.recognition, recognizedOn: flat(cur), status: cur.status }, { name: d.name, active: d.active, appliesCommon: d.appliesCommon, appliesSensitive: d.appliesSensitive, marker: d.marker, recognition: d.recognition, recognizedOn: d.recognizedOn, status: 'OFFICIAL' }), reason: 'csv', severity: 4 });
      }
      log({ module: 'admin', action: 'lists_imported', after: { file: sha256(raw as Buffer), created: preview.created, updated: preview.updated, errors: preview.errors.length, lists: [...new Set(plans.map((p) => p.key))] }, severity: 5 });
      return { imported: plans.length };
    }, 120_000);
  }
  async listsCsv(): Promise<string[][]> {
    const rows = await this.db.client.optionItem.findMany({ where: { status: 'OFFICIAL', listKey: { in: [...LIST_KEYS] } }, orderBy: [{ position: 'asc' }, { id: 'asc' }] }), yn = (v: boolean) => (v ? 'Sim' : 'Não');
    return LIST_KEYS.flatMap((k) => rows.filter((r) => r.listKey === k).map((r) => [listLabel(k), r.name, r.description, r.descriptionSensitive, yn(r.active), k === 'legalBases' ? yn(r.appliesCommon) : '', k === 'legalBases' ? yn(r.appliesSensitive) : '', r.marker ? markerLabel(r.marker as Marker) : '', r.recognition, r.recognizedOn ? formatDay(flat(r)) : '']));
  }

  /* ---------- Departamentos e processos ---------- */
  async org() {
    return this.db.client.department.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true, version: true, processes: { orderBy: { name: 'asc' }, select: { id: true, name: true, status: true, version: true, departmentId: true, _count: { select: { activities: true } } } } } });
  }
  async addDepartment(name: string): Promise<{ id: number }> {
    return this.db.tx(async (tx, log) => {
      const d = await tx.department.create({ data: { name, nameKey: fold(name), updatedBy: actor().userId } });
      log({ module: 'admin', action: 'department_created', entityType: 'department', entityId: d.id, after: { name }, severity: 4 });
      return { id: d.id };
    });
  }
  async renameDepartment(id: number, name: string, version: number): Promise<void> {
    await this.db.tx(async (tx, log) => {
      const cur = await tx.department.findUnique({ where: { id } }); if (!cur) throw notFound();
      mustChange(await tx.department.updateMany({ where: { id, version }, data: { name, nameKey: fold(name), updatedBy: actor().userId, version: { increment: 1 } } }));
      log({ module: 'admin', action: 'department_updated', entityType: 'department', entityId: id, before: { name: cur.name }, after: { name }, severity: 4 });
    });
  }
  async removeDepartment(id: number): Promise<void> {
    await this.db.tx(async (tx, log) => {
      await tx.$executeRaw`SELECT 1 FROM department WHERE id = ${id} FOR UPDATE`;
      const cur = await tx.department.findUnique({ where: { id }, include: { _count: { select: { processes: true, groups: true, dpias: true } } } });
      if (!cur) throw notFound();
      if (cur._count.processes) throw refuse('DEPARTMENT_HAS_PROCESSES');
      if (cur._count.groups || cur._count.dpias) throw refuse('DEPARTMENT_IN_USE');
      await tx.department.delete({ where: { id } });
      log({ module: 'admin', action: 'department_deleted', entityType: 'department', entityId: id, before: { name: cur.name }, severity: 5 });
    });
  }
  async addProcess(raw: string, departmentId: number): Promise<{ id: number }> {
    const name = upper(raw);
    return this.db.tx(async (tx, log) => {
      if (!(await tx.department.findUnique({ where: { id: departmentId } }))) throw invalid([{ field: 'departmentId', code: 'INVALID' }]);
      const p = await tx.process.create({ data: { name, nameKey: fold(name), departmentId, updatedBy: actor().userId } });
      log({ module: 'admin', action: 'process_created', entityType: 'process', entityId: p.id, after: { name, departmentId }, severity: 4 });
      return { id: p.id };
    });
  }
  async updateProcess(id: number, raw: string, departmentId: number, version: number): Promise<void> {
    const name = upper(raw);
    await this.db.tx(async (tx, log) => {
      const cur = await tx.process.findUnique({ where: { id } }); if (!cur) throw notFound();
      if (!(await tx.department.findUnique({ where: { id: departmentId } }))) throw invalid([{ field: 'departmentId', code: 'INVALID' }]);
      mustChange(await tx.process.updateMany({ where: { id, version }, data: { name, nameKey: fold(name), departmentId, updatedBy: actor().userId, version: { increment: 1 } } }));
      log({ module: 'admin', action: cur.departmentId !== departmentId ? 'process_moved' : 'process_updated', entityType: 'process', entityId: id, ...diff({ name: cur.name, departmentId: cur.departmentId }, { name, departmentId }), severity: 4 });
    });
  }
  async removeProcess(id: number): Promise<void> {
    await this.db.tx(async (tx, log) => {
      await tx.$executeRaw`SELECT 1 FROM process WHERE id = ${id} FOR UPDATE`;
      const cur = await tx.process.findUnique({ where: { id }, include: { _count: { select: { activities: true } } } });
      if (!cur) throw notFound();
      if (cur._count.activities) throw refuse('PROCESS_HAS_ACTIVITIES');
      await tx.process.delete({ where: { id } });
      log({ module: 'admin', action: 'process_deleted', entityType: 'process', entityId: id, before: { name: cur.name }, severity: 5 });
    });
  }
  private async orgPlan(raw: unknown, tx: Tx) {
    const { head, rows } = readCsv(raw, ['Departamento']), deps = await tx.department.findMany({ include: { processes: true } });
    const errors: RowError[] = [], seen = new Set<string>(), newDeps = new Map<string, string>(), newProcs: { dep: string; name: string }[] = [];
    let unchanged = 0;
    rows.forEach((row, n) => {
      const line = n + 2, v = rowReader(head, row), dn = v('Departamento').replace(/\s+/g, ' '), pn = upper(v('Processo'));
      if (!dn) { errors.push({ line, code: 'REQUIRED', field: 'Departamento' }); return; }
      if (dn.length > 80 || pn.length > 80) { errors.push({ line, code: 'TOO_LONG', field: dn.length > 80 ? 'Departamento' : 'Processo' }); return; }
      const dk = fold(dn), k = `${dk}|${fold(pn)}`;
      if (seen.has(k)) { errors.push({ line, code: 'ROW_REPEATED' }); return; } seen.add(k);
      const d = deps.find((x) => x.nameKey === dk); let changed = false;
      if (!d && !newDeps.has(dk)) { newDeps.set(dk, dn); changed = true; }
      if (pn && !d?.processes.some((p) => p.nameKey === fold(pn))) { newProcs.push({ dep: dk, name: pn }); changed = true; }
      if (!changed) unchanged++;
    });
    const digest = sha256(canonical({ f: sha256(raw as Buffer), d: [...newDeps.keys()], p: newProcs.map((p) => `${p.dep}|${p.name}`), e: errors.length }));
    return { newDeps, newProcs, preview: { digest, created: newDeps.size + newProcs.length, updated: 0, unchanged, errors, suggestions: [] } };
  }
  async previewOrg(raw: unknown) { return (await this.orgPlan(raw, this.db.client)).preview; }
  async importOrg(raw: unknown, digest: string): Promise<{ imported: number }> {
    return this.db.tx(async (tx, log) => {
      const { newDeps, newProcs, preview } = await this.orgPlan(raw, tx), userId = actor().userId;
      if (preview.digest !== digest) throw new AppError('IMPORT_CHANGED', 409);
      if (newDeps.size) await tx.department.createMany({ data: [...newDeps].map(([nameKey, name]) => ({ name, nameKey, updatedBy: userId })) });
      const ids = new Map((await tx.department.findMany({ select: { id: true, nameKey: true } })).map((d) => [d.nameKey, d.id]));
      if (newProcs.length) await tx.process.createMany({ data: newProcs.map((p) => ({ departmentId: ids.get(p.dep)!, name: p.name, nameKey: fold(p.name), updatedBy: userId })) });
      log({ module: 'admin', action: 'org_imported', after: { file: sha256(raw as Buffer), departments: [...newDeps.values()], processes: newProcs.length }, severity: 5 });
      return { imported: preview.created };
    }, 60_000);
  }

  /* ---------- Campos, etapas e matriz ---------- */
  async fields(module: FieldModule) {
    const [rows, custom, steps] = await Promise.all([this.db.client.fieldConfig.findMany({ where: { module } }), this.db.client.customField.findMany({ where: { module }, orderBy: { id: 'asc' } }), this.db.client.stepLabel.findUnique({ where: { module } })]);
    return {
      fields: FIELDS[module].map((d) => { const r = rows.find((x) => x.field === d.key); return { key: d.key, step: d.step, locked: d.locked, label: r?.label ?? '', help: r?.help ?? '', visible: d.locked || (r?.visible ?? true), required: d.locked ? d.required : (r?.required ?? d.required), version: r?.version ?? 0 }; }),
      custom: custom.map((c) => ({ id: c.id, step: c.step, name: c.name, type: c.type, required: c.required, active: c.active, version: c.version })), steps: { names: steps?.names ?? null, version: steps?.version ?? 0 },
    };
  }
  async setField(module: FieldModule, field: string, d: z.output<typeof fieldConfigInput>): Promise<void> {
    const def = FIELDS[module].find((f) => f.key === field); if (!def) throw notFound();
    if (def.locked && (!d.visible || d.required !== def.required)) throw refuse('FIELD_LOCKED');
    // Bases legais e dados essenciais orientam regras: campo oculto não pode ser obrigatório.
    const data = { label: d.label || null, help: d.help || null, visible: d.visible, required: d.visible && d.required, updatedBy: actor().userId };
    await this.db.tx(async (tx, log) => {
      const cur = await tx.fieldConfig.findUnique({ where: { module_field: { module, field } } });
      if ((cur?.version ?? 0) !== d.version) throw conflict();
      if (cur) mustChange(await tx.fieldConfig.updateMany({ where: { module, field, version: d.version }, data: { ...data, version: { increment: 1 } } }));
      else await tx.fieldConfig.create({ data: { module, field, ...data, version: 1 } });
      log({ module: 'admin', action: 'field_updated', entityType: 'field_config', entityId: `${module}.${field}`, ...diff({ label: cur?.label ?? null, help: cur?.help ?? null, visible: cur?.visible ?? true, required: cur?.required ?? def.required }, { label: data.label, help: data.help, visible: data.visible, required: data.required }), severity: 4 });
    });
  }
  async addCustom(d: z.output<typeof customFieldInput>): Promise<{ id: number }> {
    if (d.step >= STEP_COUNT[d.module]) throw invalid([{ field: 'step', code: 'INVALID' }]);
    const names = [...new Map(d.options.map((o) => [fold(o), o])).values()];
    if (d.type !== 'TEXT' && !names.length) throw invalid([{ field: 'options', code: 'REQUIRED' }]);
    return this.db.tx(async (tx, log) => {
      if ((await tx.customField.findMany({ where: { module: d.module }, select: { name: true } })).some((c) => fold(c.name) === fold(d.name))) throw new AppError('DUPLICATE', 409);
      const c = await tx.customField.create({ data: { module: d.module, step: d.step, name: d.name, type: d.type, required: d.required, updatedBy: actor().userId } });
      if (d.type !== 'TEXT') {
        await tx.optionList.create({ data: { key: `custom:${c.id}` } });
        await tx.optionItem.createMany({ data: names.map((name, i) => ({ listKey: `custom:${c.id}`, name, nameKey: fold(name), position: i + 1, createdBy: actor().userId })) });
      }
      log({ module: 'admin', action: 'custom_field_created', entityType: 'custom_field', entityId: c.id, after: { module: d.module, name: d.name, type: d.type, required: d.required }, severity: 4 });
      return { id: c.id };
    });
  }
  async setCustom(id: number, d: z.output<typeof customFieldUpdate>): Promise<void> {
    await this.db.tx(async (tx, log) => {
      const cur = await tx.customField.findUnique({ where: { id } }); if (!cur) throw notFound();
      const data = { name: d.name, required: d.required, active: d.active };
      mustChange(await tx.customField.updateMany({ where: { id, version: d.version }, data: { ...data, updatedBy: actor().userId, version: { increment: 1 } } }));
      log({ module: 'admin', action: 'custom_field_updated', entityType: 'custom_field', entityId: id, ...diff({ name: cur.name, required: cur.required, active: cur.active }, data), severity: 4 });
    });
  }
  async setSteps(module: 'inventory' | 'dpia', names: string[], version: number): Promise<void> {
    if (names.length !== STEP_COUNT[module]) throw invalid([{ field: 'names', code: 'INVALID' }]);
    await this.db.tx(async (tx, log) => {
      const cur = await tx.stepLabel.findUnique({ where: { module } });
      if ((cur?.version ?? 0) !== version) throw conflict();
      if (cur) mustChange(await tx.stepLabel.updateMany({ where: { module, version }, data: { names, updatedBy: actor().userId, version: { increment: 1 } } }));
      else await tx.stepLabel.create({ data: { module, names, version: 1, updatedBy: actor().userId } });
      log({ module: 'admin', action: 'steps_renamed', entityType: 'step_label', entityId: module, before: { names: cur?.names ?? null }, after: { names }, severity: 4 });
    });
  }
  async matrix() {
    const l = await this.db.client.riskMatrixVersion.findMany({ orderBy: { id: 'desc' }, take: 1 });
    return { version: l[0]?.id ?? 0, matrix: l[0]?.matrix ?? DEFAULT_MATRIX, versions: await this.db.client.riskMatrixVersion.count() };
  }
  /** Cada alteração cria nova versão. DPIA aprovado continua com a versão da aprovação. */
  async setMatrix(m: z.output<typeof matrixInput>, version: number, tx0?: { tx: Tx; log: (e: Parameters<Db['log']>[0]) => void }): Promise<{ version: number }> {
    const run = async (tx: Tx, log: (e: Parameters<Db['log']>[0]) => void) => {
      await lock(tx, LOCKS.matrix);
      const cur = await tx.riskMatrixVersion.findFirst({ orderBy: { id: 'desc' } });
      if ((cur?.id ?? 0) !== version) throw conflict();
      const n = await tx.riskMatrixVersion.create({ data: { matrix: m as unknown as Prisma.InputJsonValue, createdBy: actor().userId } });
      log({ module: 'admin', action: 'matrix_changed', entityType: 'risk_matrix_version', entityId: n.id, ...diff((cur?.matrix as Record<string, unknown> | undefined) ?? (DEFAULT_MATRIX as unknown as Record<string, unknown>), m as unknown as Record<string, unknown>), severity: 7 });
      return { version: n.id };
    };
    return tx0 ? run(tx0.tx, tx0.log) : this.db.tx(run);
  }
}
