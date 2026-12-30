import { Inject, Injectable } from '@nestjs/common';
import { ACTIVITY_OPTION_FIELDS, type ActivityInput, activityMissing, type ActivityOptionField, CsvError, type CustomValues, decodeText, fold, listOfField, parseCsv, restore, splitMulti } from '@csd/shared';
import { OptionsService } from '../admin/options.service.js';
import { inScope } from '../auth/access.js';
import { actor } from '../core/context.js';
import { canonical, sha256 } from '../core/crypto.js';
import { Db, type Tx } from '../core/db.js';
import { AppError, refuse } from '../core/errors.js';
import { COLUMNS, DPIA_NEED, MULTI, NO_DATA, ROLE } from './csv.js';
import { InventoryService, upper } from './inventory.service.js';
import { InventoryReader, type ActivityRecord } from './reader.js';

export const MAX_BYTES = 2 * 1024 * 1024, MAX_ROWS = 2000;
export interface RowError { line: number; code: string; field?: string }
interface Plan { line: number; current: ActivityRecord | null; processId: number | null; input: ActivityInput }
export interface Preview { digest: string; created: number; updated: number; unchanged: number; errors: RowError[]; suggestions: { list: string; name: string }[]; processes?: { department: string; name: string }[] }

export function readCsv(raw: unknown, required: string[]): { head: string[]; rows: string[][] } {
  if (!Buffer.isBuffer(raw) || !raw.length) throw refuse('CSV_EMPTY');
  if (raw.length > MAX_BYTES) throw new AppError('TOO_LARGE', 413);
  if (raw.includes(0)) throw refuse('CSV_INVALID');
  let all: string[][];
  try { all = parseCsv(decodeText(raw), MAX_ROWS + 1); } catch (e) { if (e instanceof CsvError) throw refuse(e.code); throw e; }
  const head = (all[0] ?? []).map((h) => h.trim());
  if (required.some((c) => !head.some((h) => fold(h) === fold(c))) || new Set(head.map(fold)).size !== head.length) throw refuse('CSV_COLUMNS', { required });
  return { head, rows: all.slice(1) };
}
/** Leitor de linha: célula vazia ou "—" conta como vazia; retira o apóstrofo da neutralização de fórmula. */
export const rowReader = (head: string[], row: string[]) => { const m = new Map(head.map((h, i) => [fold(h), i])); return (c: string): string => { const x = restore((row[m.get(fold(c)) ?? -1] ?? '').trim()); return x === '—' ? '' : x; }; };

@Injectable()
export class ImportService {
  constructor(@Inject(Db) private readonly db: Db, @Inject(OptionsService) private readonly options: OptionsService, @Inject(InventoryReader) private readonly reader: InventoryReader, @Inject(InventoryService) private readonly inventory: InventoryService) {}

  private async plan(raw: unknown, tx: Tx): Promise<{ preview: Preview; plans: Plan[] }> {
    const { head, rows } = readCsv(raw, ['Departamento', 'Processo', 'Atividade']), { access } = actor(), scope = access.edit.inventory;
    const [deps, procs, existing, items, cfg, drafts] = await Promise.all([
      tx.department.findMany(), tx.process.findMany(), this.reader.load(access.view.inventory, {}, tx), tx.optionItem.findMany({ where: { active: true } }), this.options.formConfig('inventory', tx),
      tx.dpia.findMany({ where: { current: true, status: 'DRAFT' }, select: { activityId: true } }).then((l) => new Set(l.map((d) => d.activityId))),
    ]);
    const custom = await this.options.customOf('activity', existing.map((a) => a.id), tx), activeCustom = cfg.custom.filter((c) => c.active);
    const byList = new Map<string, Map<string, { id: number; name: string; status: string }>>();
    for (const i of items) byList.set(i.listKey, (byList.get(i.listKey) ?? new Map()).set(i.nameKey, i));
    const byId = new Map(existing.map((a) => [a.id, a])), byName = new Map(existing.map((a) => [`${a.processId}|${fold(a.name)}`, a]));
    const seen = new Set<string>(), errors: RowError[] = [], plans: Plan[] = [], sug = new Map<string, { list: string; name: string }>(), newProcs = new Map<string, { department: string; name: string }>();
    let unchanged = 0;

    rows.forEach((row, n) => {
      const line = n + 2, v = rowReader(head, row), bad = (code: string, field?: string) => { errors.push({ line, code, ...(field ? { field } : {}) }); };
      const pn = upper(v('Processo')), an = upper(v('Atividade'));
      if (!v('Departamento')) return bad('REQUIRED', 'Departamento');
      if (!pn) return bad('REQUIRED', 'Processo');
      if (!an) return bad('REQUIRED', 'Atividade');
      if (pn.length > 80) return bad('TOO_LONG', 'Processo');
      if (an.length > 80) return bad('TOO_LONG', 'Atividade');
      const dep = deps.find((d) => d.nameKey === fold(v('Departamento')));
      // Departamento de outra área responde igual a inexistente.
      if (!dep || !inScope(scope, dep.id)) return bad('DEPARTMENT_UNKNOWN', 'Departamento');
      const key = `${dep.id}|${fold(pn)}|${fold(an)}`;
      if (seen.has(key)) return bad('ROW_REPEATED'); seen.add(key);
      const proc = procs.find((p) => p.departmentId === dep.id && p.nameKey === fold(pn)), idText = v('ID');
      const current = idText ? (/^\d{1,9}$/.test(idText) ? byId.get(Number(idText)) : undefined) : proc ? byName.get(`${proc.id}|${fold(an)}`) : undefined;
      if (idText && !current) return bad('ID_UNKNOWN', 'ID');
      if (current && current.processId !== proc?.id) return bad('CANNOT_MOVE');
      if (current) { if (seen.has(`#${current.id}`)) return bad('ROW_REPEATED'); seen.add(`#${current.id}`); }

      const refs = (f: ActivityOptionField) => current?.options[f].map((i) => ({ id: i.id })) ?? [];
      const input: ActivityInput = {
        departmentId: dep.id, process: proc ? { id: proc.id } : { name: pn }, name: an, description: v('Descrição') || (current?.description ?? ''), noPersonalData: current?.noPersonalData ?? false,
        role: (current?.role ?? null) as ActivityInput['role'], essential: current?.essential ?? null, disposal: current?.disposal ?? null, encryption: current?.encryption ?? null,
        dpiaNeed: (current?.dpiaNeed ?? 'TO_ASSESS') as ActivityInput['dpiaNeed'], options: Object.fromEntries(ACTIVITY_OPTION_FIELDS.map((f) => [f, refs(f)])) as ActivityInput['options'],
        custom: this.currentCustom(custom.get(current?.id ?? 0), activeCustom), ...(current ? { version: current.version } : {}),
      };
      if (input.description.length > 160) return bad('TOO_LONG', 'Descrição');
      const pick = <T extends string>(c: string, map: Record<T, string>, set: (x: T) => void): boolean => {
        const x = v(c); if (!x) return true;
        const k = (Object.keys(map) as T[]).find((y) => fold(map[y]) === fold(x)); if (!k) { bad('INVALID', c); return false; } set(k); return true;
      };
      const YN = { yes: 'Sim', no: 'Não' };
      if (!pick('Papel', ROLE, (x) => { input.role = x; }) || !pick('DPIA', DPIA_NEED, (x) => { input.dpiaNeed = x; }) || !pick('Descarte', YN, (x) => { input.disposal = x === 'yes'; })
        || !pick('Criptografia', YN, (x) => { input.encryption = x === 'yes'; }) || !pick('Essencial', YN, (x) => { input.essential = x === 'yes'; })) return;
      // Cancelar o rascunho pede justificativa, que o arquivo não tem: a mudança é feita pela tela.
      if (current && input.dpiaNeed === 'NOT_REQUIRED' && drafts.has(current.id)) return bad('DPIA_DRAFT_OPEN', 'DPIA');
      const news: { list: string; name: string }[] = [];
      for (const [c, f] of Object.entries(MULTI) as [string, ActivityOptionField][]) {
        const cell = v(c); if (!cell) continue;
        if (f === 'personalData' && fold(cell) === fold(NO_DATA)) { input.noPersonalData = true; input.options.personalData = []; continue; }
        if (f === 'personalData') input.noPersonalData = false;
        const values = splitMulti(cell);
        if (values.some((x) => x.length > 120) || values.length > 60) return bad('TOO_LONG', c);
        if (f === 'retention' && values.length > 1) return bad('INVALID', c);
        const lists = f === 'nonEssentialData' ? ['personalData', 'sensitiveData'] : [listOfField('inventory', f)!];
        input.options[f] = values.map((name) => {
          const i = lists.map((l) => byList.get(l)?.get(fold(name))).find(Boolean);
          if (i) return { id: i.id };
          if (f !== 'nonEssentialData') news.push({ list: lists[0]!, name });
          return { text: name };
        });
      }
      for (const cf of activeCustom) {
        const cell = v(cf.name); if (!cell) continue;
        if (cf.type === 'TEXT') { if (cell.length > 200) return bad('TOO_LONG', cf.name); input.custom[String(cf.id)] = cell; continue; }
        const found = splitMulti(cell).map((x) => byList.get(`custom:${cf.id}`)?.get(fold(x)));
        if (found.some((x) => !x) || (cf.type === 'SINGLE' && found.length > 1)) return bad('INVALID', cf.name);
        input.custom[String(cf.id)] = found.map((x) => ({ id: x!.id }));
      }
      if (input.essential !== false) { input.options.nonEssentialData = []; input.options.nonEssentialReasons = []; }
      const miss = activityMissing(input, cfg)[0];
      if (miss) return bad(miss.code === 'REQUIRED' ? 'REQUIRED' : 'INVALID', miss.field.startsWith('custom:') ? (activeCustom.find((c) => `custom:${c.id}` === miss.field)?.name ?? miss.field) : `field.inventory.${miss.field}`);
      if (current && this.same(current, input, this.currentCustom(custom.get(current.id), activeCustom))) { unchanged++; return; }
      news.forEach((s) => sug.set(`${s.list}|${fold(s.name)}`, s));
      if (!proc) newProcs.set(`${dep.id}|${fold(pn)}`, { department: dep.name, name: pn });
      plans.push({ line, current: current ?? null, processId: proc?.id ?? null, input });
    });
    const created = plans.filter((p) => !p.current).length;
    // Resumo do que foi conferido. Se o inventário mudar antes da confirmação, o resumo muda e a gravação é recusada.
    const digest = sha256(canonical({ file: sha256(raw as Buffer), plans: plans.map((p) => [p.line, p.current?.id ?? null, p.current?.version ?? null]), errors: errors.map((e) => [e.line, e.code]) }));
    return { plans, preview: { digest, created, updated: plans.length - created, unchanged, errors, suggestions: [...sug.values()], processes: [...newProcs.values()] } };
  }
  private currentCustom(v: { fieldId: number; text: string | null; item: { id: number } | null }[] | undefined, fields: { id: number; type: string }[]): CustomValues {
    return Object.fromEntries(fields.flatMap((f) => { const x = (v ?? []).filter((y) => y.fieldId === f.id); return x.length ? [[String(f.id), f.type === 'TEXT' ? (x[0]!.text ?? '') : x.flatMap((y) => (y.item ? [{ id: y.item.id }] : []))]] : []; }));
  }
  private same(a: ActivityRecord, d: ActivityInput, custom: CustomValues): boolean {
    const set = (l: unknown[]) => l.map(canonical).sort();
    return a.name === d.name && a.description === d.description && a.noPersonalData === d.noPersonalData && a.role === d.role && a.essential === d.essential && a.disposal === d.disposal && a.encryption === d.encryption
      && a.dpiaNeed === d.dpiaNeed && ACTIVITY_OPTION_FIELDS.every((f) => canonical(set(a.options[f].map((i) => ({ id: i.id })))) === canonical(set(d.options[f]))) && canonical(custom) === canonical(d.custom);
  }

  async preview(raw: unknown): Promise<Preview> { return (await this.plan(raw, this.db.client)).preview; }
  async confirm(raw: unknown, digest: string): Promise<{ imported: number }> {
    return this.db.tx(async (tx, log) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(746201)`;
      const { plans, preview } = await this.plan(raw, tx);
      if (preview.digest !== digest) throw new AppError('IMPORT_CHANGED', 409);
      for (const p of plans) {
        const processId = p.processId ?? (await this.inventory.process(tx, log, p.input));
        await this.inventory.write(tx, log, p.current, processId, p.input, 'IMPORTED');
      }
      log({ module: 'inventory', action: 'inventory_imported', after: { file: sha256(raw as Buffer), created: preview.created, updated: preview.updated, unchanged: preview.unchanged, errors: preview.errors.length }, severity: 5 });
      return { imported: plans.length };
    }, 180_000);
  }
  template(): string[] { return [...COLUMNS]; }
}
