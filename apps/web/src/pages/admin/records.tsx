import { type FormEvent, useState } from 'react';
import { ArrowDown, ArrowUp, Plus } from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router';
import { fold, isMessageKey, type Marker, MARKERS, type OptionItemInput } from '@csd/shared';
import { api, ApiError, exportFile } from '../../lib/api.js';
import { useLoad } from '../../lib/hooks.js';
import { type T, useI18n } from '../../lib/i18n.js';
import { useMe } from '../../lib/session.js';
import { Chip, Empty, Loaded, Page, Pager, Table, Tabs } from '../../ui/data.js';
import { Dialog, ErrorNote, issueOf, Note, useAction, useFeedback } from '../../ui/feedback.js';
import { Area, Btn, Check, Field, Select, Text } from '../../ui/form.js';
import { CsvImport } from '../inventory.js';
import { back, useCanEdit } from './common.js';

interface ListInfo { key: string; name: string | null; items: number; suggested: number }
interface Item extends OptionItemInput { id: number; version: number; used: number }
interface Suggestion { id: number; listKey: string; name: string; used: number }
interface ProcessSuggestion { id: number; name: string; departmentId: number; departmentName: string; used: number }
interface Process { id: number; name: string; status: 'OFFICIAL' | 'SUGGESTED'; version: number; departmentId: number; _count: { activities: number } }
interface Department { id: number; name: string; version: number; processes: Process[] }
const listName = (t: T, key: string, custom: string | null | undefined): string => { const k = `list.${key}`; return isMessageKey(k) ? t(k) : (custom ?? key); };
type Tab = 'lists' | 'org' | 'suggestions';

export function RecordsPage() {
  const { t } = useI18n(), [sp, setSp] = useSearchParams(), tab = (['lists', 'org', 'suggestions'] as const).find((x) => x === sp.get('aba')) ?? 'lists', lists = useLoad<ListInfo[]>('/admin/lists'), procs = useLoad<ProcessSuggestion[]>('/admin/suggestions/processes'), waiting = (lists.data ?? []).reduce((n, l) => n + l.suggested, 0) + (procs.data?.length ?? 0);
  return (
    <Page title={t('admin.records')} back={back(t('module.admin'))}><Tabs<Tab> value={tab} onChange={(v) => setSp({ aba: v })} tabs={[{ value: 'lists', label: t('records.lists') }, { value: 'org', label: t('records.org') }, { value: 'suggestions', label: t('records.suggestions', { n: waiting }) }]} />
      {tab === 'lists' && <Lists load={lists} />}{tab === 'org' && <Org />}{tab === 'suggestions' && <><Loaded load={procs}>{(l) => (l.length ? <ProcessSuggestions rows={l} onChange={procs.reload} /> : null)}</Loaded><Suggestions lists={lists.data ?? []} onChange={lists.reload} quiet={!!procs.data?.length} /></>}</Page>
  );
}
function Lists({ load }: { load: ReturnType<typeof useLoad<ListInfo[]>> }) {
  const { t } = useI18n(), edit = useCanEdit(), me = useMe(), [page, setPage] = useState(1), [importing, setImporting] = useState(false), { run, busy, error } = useAction();
  if (importing) return <><div><Btn onClick={() => setImporting(false)}>{t('records.backToLists')}</Btn></div><Note>{t('records.importLists')}</Note><CsvImport base="/admin/lists/import" template="/api/admin/lists/template" onDone={() => { setImporting(false); load.reload(); }} /></>;
  return (
    <Loaded load={load}>{(l) => <><p>{t('records.listsText')}</p><div className="flex flex-wrap gap-2">{edit && <Btn kind="primary" onClick={() => setImporting(true)}>{t('ui.importCsv')}</Btn>}{me.caps.export && <Btn disabled={busy} onClick={() => void run(() => exportFile('/admin/lists/export'), t('ui.exported'))}>{t('ui.exportCsv')}</Btn>}</div><ErrorNote error={error} />
      <Table label={t('records.lists')}><thead><tr><th>{t('records.list')}</th><th>{t('records.items')}</th><th>{t('records.waiting')}</th></tr></thead><tbody>{l.slice((page - 1) * 10, page * 10).map((x) => <tr key={x.key}><td><Link to={`/administracao/cadastros/${encodeURIComponent(x.key)}`} className="font-bold">{listName(t, x.key, x.name)}</Link></td><td>{x.items}</td><td>{x.suggested}</td></tr>)}</tbody></Table><Pager page={page} total={l.length} onPage={setPage} /></>}</Loaded>
  );
}
const blank: OptionItemInput = { name: '', description: '', descriptionSensitive: '', active: true, appliesCommon: false, appliesSensitive: false, marker: null, recognition: '', recognizedOn: '' };
export function ListPage() {
  const { key = '' } = useParams(), { t, day } = useI18n(), edit = useCanEdit(), lists = useLoad<ListInfo[]>('/admin/lists'), load = useLoad<Item[]>(`/admin/lists/${encodeURIComponent(key)}/items`), [q, setQ] = useState(''), [page, setPage] = useState(1), [form, setForm] = useState<Item | 'new' | null>(null), { run, busy, error } = useAction(), { confirm } = useFeedback();
  const title = listName(t, key, lists.data?.find((l) => l.key === key)?.name);
  const move = (all: Item[], id: number, by: number) => { const ids = all.map((i) => i.id), a = ids.indexOf(id), b = a + by; [ids[a], ids[b]] = [ids[b]!, ids[a]!]; void run(async () => { await api.put(`/admin/lists/${encodeURIComponent(key)}/order`, { ids }); load.reload(); }); };
  const remove = async (i: Item) => { if (await confirm({ title: t('records.delete'), text: t('records.deleteText', { name: i.name }), action: t('ui.delete'), danger: true })) void run(async () => { await api.del(`/admin/items/${i.id}`); load.reload(); }, t('records.deleted')); };
  return (
    <Page title={title} back={{ to: '/administracao/cadastros', label: t('admin.records') }} actions={edit && <Btn kind="primary" onClick={() => setForm('new')}><Plus aria-hidden className="size-4" />{t('records.add')}</Btn>}><ErrorNote error={error} />
      <Loaded load={load}>{(all) => { const hit = all.filter((i) => fold(i.name).includes(fold(q))); return all.length ? <><Text aria-label={t('records.search')} placeholder={t('records.search')} value={q} onChange={(v) => { setQ(v); setPage(1); }} className="sm:max-w-sm" />
        <Table label={title}><thead><tr><th className="min-w-48">{t('records.name')}</th><th className="min-w-56">{t('records.description')}</th>{key === 'legalBases' && <th>{t('records.applies')}</th>}<th>{t('ui.status')}</th><th>{t('records.used')}</th>{edit && <th>{t('ui.action')}</th>}</tr></thead><tbody>{hit.slice((page - 1) * 10, page * 10).map((i) => { const at = all.indexOf(i); return <tr key={i.id}><td><b>{i.name}</b>{i.marker && <span className="block text-sm text-muted">{t('records.rule', { name: t(`marker.${i.marker}`) })}</span>}{i.recognition && <span className="block text-sm text-muted">{t('transfer.recognized', { rule: i.recognition, day: day(i.recognizedOn) })}</span>}</td><td>{i.description || '—'}</td>{key === 'legalBases' && <td>{[i.appliesCommon && t('records.common'), i.appliesSensitive && t('records.sensitive')].filter(Boolean).join(', ')}</td>}<td>{i.active ? <Chip tone="ok">{t('ui.active')}</Chip> : <Chip>{t('ui.inactive')}</Chip>}</td><td>{i.used}</td>
          {edit && <td><span className="flex flex-wrap gap-1"><Btn kind="link" onClick={() => setForm(i)}>{t('ui.edit')}</Btn><Btn kind="link" aria-label={t('records.up', { name: i.name })} disabled={busy || at === 0 || !!q} onClick={() => move(all, i.id, -1)}><ArrowUp aria-hidden className="size-4" /></Btn><Btn kind="link" aria-label={t('records.down', { name: i.name })} disabled={busy || at === all.length - 1 || !!q} onClick={() => move(all, i.id, 1)}><ArrowDown aria-hidden className="size-4" /></Btn>{i.used === 0 && <Btn kind="link" disabled={busy} onClick={() => void remove(i)}>{t('ui.delete')}</Btn>}</span></td>}</tr>; })}</tbody></Table><Pager page={page} total={hit.length} onPage={setPage} /></> : <Empty>{t('records.emptyList')}</Empty>; }}</Loaded>
      <Dialog title={t(form === 'new' ? 'records.add' : 'records.edit')} open={!!form} onClose={() => setForm(null)}>{form && <ItemForm listKey={key} item={form === 'new' ? null : form} onDone={() => { setForm(null); load.reload(); }} />}</Dialog></Page>
  );
}
function ItemForm({ listKey, item, onDone }: { listKey: string; item: Item | null; onDone(): void }) {
  const { t } = useI18n(), { run, busy, error, issues } = useAction(), { confirm } = useFeedback(), basis = listKey === 'legalBases', markers = (Object.keys(MARKERS) as Marker[]).filter((m) => MARKERS[m] === listKey);
  const [d, set] = useState<OptionItemInput>(() => (item ? { name: item.name, description: item.description, descriptionSensitive: item.descriptionSensitive, active: item.active, appliesCommon: item.appliesCommon, appliesSensitive: item.appliesSensitive, marker: item.marker, recognition: item.recognition, recognizedOn: item.recognizedOn } : blank)), put = (o: Partial<OptionItemInput>) => set((x) => ({ ...x, ...o }));
  const save = async (e: FormEvent) => {
    e.preventDefault(); let ask = false;
    const send = (ok: boolean) => run(async () => { try { if (item) await api.put(`/admin/items/${item.id}`, { ...d, version: item.version, confirm: ok }); else await api.post(`/admin/lists/${encodeURIComponent(listKey)}/items`, d); } catch (x) { if (x instanceof ApiError && x.code === 'CONFIRM_REQUIRED') { ask = true; return; } throw x; } });
    let ok = await send(false);
    if (ask) { if (!(await confirm({ title: t('records.confirmTitle'), text: t('error.CONFIRM_REQUIRED'), action: t('ui.confirm') }))) return; ok = await send(true); }
    if (ok) onDone();
  };
  return (
    <form onSubmit={(e) => void save(e)} className="flex flex-col gap-4">{item && item.used > 0 && <Note>{t('records.renameNote', { n: item.used })}</Note>}<ErrorNote error={error} />
      <Field label={t('records.name')} required error={issueOf(t, issues, 'name')}>{(p) => <Text {...p} value={d.name} max={120} onChange={(name) => put({ name })} />}</Field>
      <Field label={t(basis ? 'records.descriptionCommon' : 'records.description')} hint={t('records.descriptionHint')}>{(p) => <Area {...p} value={d.description} max={600} rows={3} onChange={(description) => put({ description })} />}</Field>
      {basis && <><Field label={t('records.descriptionSensitive')}>{(p) => <Area {...p} value={d.descriptionSensitive} max={600} rows={3} onChange={(descriptionSensitive) => put({ descriptionSensitive })} />}</Field><Field group label={t('records.applies')} required error={issueOf(t, issues, 'appliesCommon')}>{() => <div><Check checked={d.appliesCommon} onChange={(appliesCommon) => put({ appliesCommon })}>{t('records.common')}</Check><Check checked={d.appliesSensitive} onChange={(appliesSensitive) => put({ appliesSensitive })}>{t('records.sensitive')}</Check></div>}</Field></>}
      {markers.length > 0 && <Field label={t('records.marker')} hint={t(`markerHelp.${markers[0]!}`)}>{(p) => <Select {...p} value={d.marker ?? ''} empty={t('records.noMarker')} onChange={(v) => put({ marker: v || null, ...(v === 'brazil' ? { recognition: '', recognizedOn: '' } : {}) })} options={markers.map((m) => ({ value: m, label: t(`marker.${m}`) }))} />}</Field>}
      {listKey === 'locations' && d.marker !== 'brazil' && <div className="grid grid-cols-1 gap-4 sm:grid-cols-[2fr_1fr]"><Field label={t('records.recognition')} hint={t('records.recognitionHint')} error={issueOf(t, issues, 'recognition')}>{(p) => <Text {...p} value={d.recognition} max={160} onChange={(recognition) => put({ recognition })} />}</Field><Field label={t('records.recognizedOn')} error={issueOf(t, issues, 'recognizedOn')}>{(p) => <Text {...p} type="date" value={d.recognizedOn} onChange={(recognizedOn) => put({ recognizedOn })} />}</Field></div>}
      <Check checked={d.active} onChange={(active) => put({ active })}>{t('records.activeText')}</Check><div className="flex justify-end"><Btn type="submit" kind="primary" disabled={busy || !d.name.trim()}>{t('ui.save')}</Btn></div></form>
  );
}
/** Processos digitados ou importados por quem não administra: aprovar ou passar as atividades para um já existente. */
function ProcessSuggestions({ rows: l, onChange }: { rows: ProcessSuggestion[]; onChange(): void }) {
  const { t } = useI18n(), edit = useCanEdit(), [page, setPage] = useState(1), [open, setOpen] = useState<ProcessSuggestion | null>(null), { run, busy, error } = useAction(), last = Math.max(1, Math.ceil(l.length / 10)), at = Math.min(page, last);
  const approve = (ids: number[]) => void run(() => api.post('/admin/suggestions/processes/approve', { ids }), t('records.approved')).then((ok) => { if (ok) onChange(); });
  return (
    <section className="flex flex-col gap-3"><h2>{t('records.processSuggestions')}</h2><p>{t('records.processSuggestionsText')}</p>{!open && <ErrorNote error={error} />}
      <Table label={t('records.processSuggestions')}><thead><tr><th className="min-w-48">{t('inventory.process')}</th><th>{t('ui.department')}</th><th>{t('records.activities')}</th>{edit && <th>{t('ui.action')}</th>}</tr></thead>
        <tbody>{l.slice((at - 1) * 10, at * 10).map((p) => <tr key={p.id}><td><b>{p.name}</b></td><td>{p.departmentName}</td><td>{p.used}</td>{edit && <td><Btn kind="link" aria-label={`${t('records.approveOne')}: ${p.name}`} disabled={busy} onClick={() => approve([p.id])}>{t('records.approveOne')}</Btn><Btn kind="link" aria-label={`${t('records.merge')}: ${p.name}`} onClick={() => setOpen(p)}>{t('records.merge')}</Btn></td>}</tr>)}</tbody></Table><Pager page={at} total={l.length} onPage={setPage} />
      <Dialog title={open?.name ?? ''} open={!!open} onClose={() => setOpen(null)}>{open && <MergeProcess p={open} onDone={() => { setOpen(null); onChange(); }} />}</Dialog></section>
  );
}
function MergeProcess({ p: s, onDone }: { p: ProcessSuggestion; onDone(): void }) {
  const { t } = useI18n(), load = useLoad<Department[]>('/admin/org'), [to, setTo] = useState(''), { run, busy, error } = useAction();
  return <Loaded load={load}>{(l) => <><p>{t('records.mergeProcessText')}</p><ErrorNote error={error} /><Field label={t('records.mergeIntoProcess')}>{(p) => <Select {...p} value={to} empty={t('ui.select')} onChange={setTo} options={(l.find((d) => d.id === s.departmentId)?.processes ?? []).filter((x) => x.status === 'OFFICIAL').map((x) => ({ value: String(x.id), label: x.name }))} />}</Field><div className="flex justify-end"><Btn kind="primary" disabled={busy || !to} onClick={() => void run(() => api.post(`/admin/suggestions/processes/${s.id}/merge`, { targetId: Number(to) }), t('records.merged')).then((ok) => { if (ok) onDone(); })}>{t('records.merge')}</Btn></div></>}</Loaded>;
}
function Suggestions({ lists, onChange, quiet }: { lists: ListInfo[]; onChange(): void; quiet: boolean }) {
  const { t } = useI18n(), edit = useCanEdit(), load = useLoad<Suggestion[]>('/admin/suggestions'), [sel, setSel] = useState<number[]>([]), [page, setPage] = useState(1), [open, setOpen] = useState<{ s: Suggestion; mode: 'merge' | 'basis' } | null>(null), { run, busy, error } = useAction();
  const after = () => { setSel([]); setOpen(null); load.reload(); onChange(); };
  return (
    <Loaded load={load}>{(l) => { const rows = l.slice((page - 1) * 10, page * 10), usable = rows.filter((s) => s.listKey !== 'legalBases'); return l.length ? <><p>{t('records.suggestionsText')}</p><ErrorNote error={error} />
      {edit && <div><Btn kind="primary" disabled={busy || !sel.length} onClick={() => void run(() => api.post('/admin/suggestions/approve', { ids: sel }), t('records.approved')).then((ok) => { if (ok) after(); })}>{t('records.approve', { n: sel.length })}</Btn></div>}
      <Table label={t('records.suggestionsTitle')}><thead><tr>{edit && <th><input type="checkbox" className="size-5 accent-brand" aria-label={t('records.selectAll')} checked={usable.length > 0 && usable.every((s) => sel.includes(s.id))} onChange={(e) => setSel(e.target.checked ? [...new Set([...sel, ...usable.map((s) => s.id)])] : sel.filter((id) => !usable.some((s) => s.id === id)))} /></th>}<th className="min-w-48">{t('records.name')}</th><th>{t('records.list')}</th><th>{t('records.used')}</th>{edit && <th>{t('ui.action')}</th>}</tr></thead>
        <tbody>{rows.map((s) => <tr key={s.id}>{edit && <td><input type="checkbox" className="size-5 accent-brand" aria-label={s.name} disabled={s.listKey === 'legalBases'} checked={sel.includes(s.id)} onChange={(e) => setSel(e.target.checked ? [...sel, s.id] : sel.filter((x) => x !== s.id))} /></td>}<td><b>{s.name}</b></td><td>{listName(t, s.listKey, lists.find((x) => x.key === s.listKey)?.name)}</td><td>{s.used}</td>{edit && <td><Btn kind="link" onClick={() => setOpen({ s, mode: 'merge' })}>{t('records.merge')}</Btn>{s.listKey === 'legalBases' && <Btn kind="link" onClick={() => setOpen({ s, mode: 'basis' })}>{t('records.complete')}</Btn>}</td>}</tr>)}</tbody></Table><Pager page={page} total={l.length} onPage={setPage} />
      <Dialog title={open?.s.name ?? ''} open={!!open} onClose={() => setOpen(null)}>{open?.mode === 'merge' && <Merge s={open.s} onDone={after} />}{open?.mode === 'basis' && <BasisForm s={open.s} onDone={after} />}</Dialog></> : quiet ? null : <Empty>{t('records.noSuggestions')}</Empty>; }}</Loaded>
  );
}
/** Base legal sugerida: incluir com o mesmo nome transforma a sugestão em item oficial. */
function BasisForm({ s, onDone }: { s: Suggestion; onDone(): void }) {
  const { t } = useI18n(), { run, busy, error } = useAction(), [c, setC] = useState(false), [n, setN] = useState(false);
  return <><p>{t('error.BASIS_NEEDS_EDIT')}</p><ErrorNote error={error} /><Check checked={c} onChange={setC}>{t('records.common')}</Check><Check checked={n} onChange={setN}>{t('records.sensitive')}</Check><div className="flex justify-end"><Btn kind="primary" disabled={busy || (!c && !n)} onClick={() => void run(() => api.post('/admin/lists/legalBases/items', { ...blank, name: s.name, appliesCommon: c, appliesSensitive: n }), t('records.approved')).then((ok) => { if (ok) onDone(); })}>{t('ui.save')}</Btn></div></>;
}
function Merge({ s, onDone }: { s: Suggestion; onDone(): void }) {
  const { t } = useI18n(), load = useLoad<Item[]>(`/admin/lists/${encodeURIComponent(s.listKey)}/items`), [to, setTo] = useState(''), { run, busy, error } = useAction();
  return <Loaded load={load}>{(l) => <><p>{t('records.mergeText')}</p><ErrorNote error={error} /><Field label={t('records.mergeInto')}>{(p) => <Select {...p} value={to} empty={t('ui.select')} onChange={setTo} options={l.map((i) => ({ value: String(i.id), label: i.name }))} />}</Field><div className="flex justify-end"><Btn kind="primary" disabled={busy || !to} onClick={() => void run(() => api.post(`/admin/suggestions/${s.id}/merge`, { targetId: Number(to) }), t('records.merged')).then((ok) => { if (ok) onDone(); })}>{t('records.merge')}</Btn></div></>}</Loaded>;
}
type OrgEdit = { kind: 'department'; row: Department | null } | { kind: 'process'; row: Process | null; departmentId: number };
function Org() {
  const { t } = useI18n(), edit = useCanEdit(), load = useLoad<Department[]>('/admin/org'), [form, setForm] = useState<OrgEdit | null>(null), [page, setPage] = useState(1), [importing, setImporting] = useState(false), { run, busy, error } = useAction(), { confirm } = useFeedback();
  const remove = async (path: string, name: string) => { if (await confirm({ title: t('records.delete'), text: t('records.deleteText', { name }), action: t('ui.delete'), danger: true })) void run(async () => { await api.del(path); load.reload(); }, t('records.deleted')); };
  if (importing) return <><div><Btn onClick={() => setImporting(false)}>{t('records.backToOrg')}</Btn></div><Note>{t('records.importOrg')}</Note><CsvImport base="/admin/org/import" template="/api/admin/org/template" onDone={() => { setImporting(false); load.reload(); }} /></>;
  return (
    <Loaded load={load}>{(l) => <><p>{t('records.orgText')}</p>{edit && <div className="flex flex-wrap gap-2"><Btn kind="primary" onClick={() => setForm({ kind: 'department', row: null })}><Plus aria-hidden className="size-4" />{t('records.addDepartment')}</Btn><Btn onClick={() => setImporting(true)}>{t('ui.importCsv')}</Btn></div>}<ErrorNote error={error} />
      {l.length ? l.slice((page - 1) * 10, page * 10).map((d) => <details key={d.id} className="card p-0!"><summary className="min-h-12 cursor-pointer px-4 py-3 font-bold">{d.name} <span className="font-normal text-muted">({t('inventory.processCount', { n: d.processes.length })})</span></summary><div className="flex flex-col gap-2 border-t border-line p-4">
        {edit && <div className="flex flex-wrap gap-2"><Btn onClick={() => setForm({ kind: 'process', row: null, departmentId: d.id })}>{t('records.addProcess')}</Btn><Btn kind="link" onClick={() => setForm({ kind: 'department', row: d })}>{t('records.rename')}</Btn>{!d.processes.length && <Btn kind="link" disabled={busy} onClick={() => void remove(`/admin/departments/${d.id}`, d.name)}>{t('ui.delete')}</Btn>}</div>}
        <ul>{d.processes.map((p) => <li key={p.id} className="flex flex-wrap items-center gap-2 border-t border-line py-1"><span className="min-w-0 flex-1 break-words">{p.name} <span className="text-sm text-muted">({t('lookup.activities', { n: p._count.activities })})</span></span>{edit && <Btn kind="link" onClick={() => setForm({ kind: 'process', row: p, departmentId: d.id })}>{t('records.renameMove')}</Btn>}{edit && !p._count.activities && <Btn kind="link" disabled={busy} onClick={() => void remove(`/admin/processes/${p.id}`, p.name)}>{t('ui.delete')}</Btn>}</li>)}</ul></div></details>) : <Empty>{t('records.emptyOrg')}</Empty>}<Pager page={page} total={l.length} onPage={setPage} />
      <Dialog title={t(form?.kind === 'department' ? (form.row ? 'records.rename' : 'records.addDepartment') : form?.row ? 'records.renameMove' : 'records.addProcess')} open={!!form} onClose={() => setForm(null)}>{form && <OrgForm e={form} departments={l} onDone={() => { setForm(null); load.reload(); }} />}</Dialog></>}</Loaded>
  );
}
function OrgForm({ e, departments, onDone }: { e: OrgEdit; departments: Department[]; onDone(): void }) {
  const { t } = useI18n(), { run, busy, error } = useAction(), [name, setName] = useState(e.row?.name ?? ''), [dep, setDep] = useState(e.kind === 'process' ? String(e.departmentId) : ''), base = e.kind === 'department' ? '/admin/departments' : '/admin/processes', body = { name, ...(e.kind === 'process' ? { departmentId: Number(dep) } : {}) };
  const save = async (x: FormEvent) => { x.preventDefault(); if (await run(() => (e.row ? api.put(`${base}/${e.row.id}`, { ...body, version: e.row.version }) : api.post(base, body)), t('admin.saved'))) onDone(); };
  return <form onSubmit={(x) => void save(x)} className="flex flex-col gap-4"><ErrorNote error={error} /><Field label={t('records.name')} required>{(p) => <Text {...p} value={name} max={80} onChange={setName} />}</Field>{e.kind === 'process' && <Field label={t('ui.department')} hint={e.row && Number(dep) !== e.departmentId ? t('inventory.moveWarn') : undefined}>{(p) => <Select {...p} value={dep} onChange={setDep} options={departments.map((d) => ({ value: String(d.id), label: d.name }))} />}</Field>}<div className="flex justify-end"><Btn type="submit" kind="primary" disabled={busy || !name.trim()}>{t('ui.save')}</Btn></div></form>;
}
