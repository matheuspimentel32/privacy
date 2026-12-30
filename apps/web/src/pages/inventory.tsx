import { useState } from 'react';
import { ChevronDown, ChevronRight, Download, FileCheck2, Plus, Upload } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { ACTIVITY_STATUS, type ActivityDisplayStatus } from '@csd/shared';
import { api, downloadUrl, exportFile, query } from '../lib/api.js';
import { useDebounced, useLoad } from '../lib/hooks.js';
import { useI18n } from '../lib/i18n.js';
import { useMe } from '../lib/session.js';
import { ActivityChip, Empty, Loaded, Page, Pager, Table } from '../ui/data.js';
import { ErrorNote, issueText, Note, useAction, useFeedback } from '../ui/feedback.js';
import { Btn, btnClass, Select, Text } from '../ui/form.js';

interface Row { id: number; name: string; status: ActivityDisplayStatus; reviewedAt: string | null; expiresInDays: number | null; nature: { name: string; sensitive: boolean }[]; more: number }
interface Department { id: number; name: string; processCount: number; pending: number; processes: { id: number; name: string; activities: Row[] }[] }
type StatusFilter = 'pending' | 'noDpia' | 'transfer' | ActivityDisplayStatus;

export function ExportButtons({ path }: { path: (f: 'csv' | 'pdf') => string }) {
  const { t } = useI18n(), { run, busy, error } = useAction();
  return <>{(['csv', 'pdf'] as const).map((f) => <Btn key={f} disabled={busy} onClick={() => void run(() => exportFile(path(f)), t('ui.exported'))}><Download aria-hidden className="size-4" />{t(f === 'csv' ? 'ui.exportCsv' : 'ui.exportPdf')}</Btn>)}{error && <div className="basis-full"><ErrorNote error={error} /></div>}</>;
}
export function InventoryPage() {
  const { t, day } = useI18n(), me = useMe(), [q, setQ] = useSearchParams(), [text, setText] = useState(q.get('q') ?? ''), search = useDebounced(text.trim()), status = (q.get('status') ?? '') as StatusFilter | '';
  const load = useLoad<{ departments: Department[] }>(`/inventory${query({ q: search, status })}`), filtering = !!(search || status), [toggled, setToggled] = useState<Set<string>>(new Set()), edit = me.levels.inventory === 2;
  // Fechados ao abrir. Com busca ou filtro, já abre no resultado.
  const isOpen = (k: string) => toggled.has(`${filtering}${k}`) !== filtering, flip = (k: string) => setToggled((s) => { const n = new Set(s), x = `${filtering}${k}`; if (!n.delete(x)) n.add(x); return n; });
  return (
    <Page title={t('module.inventory')} intro={t('inventory.intro')} actions={<>{edit && <Link to="/inventario/nova" className={btnClass('primary')}><Plus aria-hidden className="size-4" />{t('inventory.new')}</Link>}{edit && <Link to="/inventario/importar" className={btnClass()}><Upload aria-hidden className="size-4" />{t('ui.importCsv')}</Link>}<Link to="/inventario/conferir-dossie" className={btnClass()}><FileCheck2 aria-hidden className="size-4" />{t('dossier.checkTitle')}</Link>{me.caps.export && <ExportButtons path={(f) => `/inventory/export/${f}${query({ q: search, status })}`} />}</>}>
      <div className="flex flex-wrap gap-2"><Text aria-label={t('inventory.search')} placeholder={t('inventory.search')} value={text} onChange={setText} max={120} className="sm:max-w-sm" />
        <Select<StatusFilter> aria-label={t('ui.status')} value={status} empty={t('inventory.anyStatus')} onChange={(v) => setQ(v ? { status: v } : {}, { replace: true })} options={[{ value: 'pending', label: t('inventory.pendingAll') }, { value: 'transfer', label: t('inventory.transferPending') }, ...[...ACTIVITY_STATUS, 'EXPIRED' as const].map((s) => ({ value: s, label: t(`status.activity.${s}`) })), ...(me.levels.dpia ? [{ value: 'noDpia' as const, label: t('inventory.noDpia') }] : [])]} className="sm:max-w-xs" /></div>
      <Loaded load={load}>{({ departments }) => (departments.length ? <div className="flex flex-col gap-2">{departments.map((d) => (
        <section key={d.id} className="rounded-lg border border-line bg-surface">
          <h2 className="text-base!"><button type="button" aria-expanded={isOpen(`d${d.id}`)} onClick={() => flip(`d${d.id}`)} className="flex min-h-14 w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-left hover:bg-canvas">{isOpen(`d${d.id}`) ? <ChevronDown aria-hidden className="size-5" /> : <ChevronRight aria-hidden className="size-5" />}<span className="min-w-0 flex-1 break-words">{d.name}</span><span className="text-sm font-normal text-muted">{t('inventory.processCount', { n: d.processCount })}</span>{d.pending > 0 && <span className="rounded-md bg-amber-soft px-2 py-0.5 text-sm text-amber">{t('inventory.pendingCount', { n: d.pending })}</span>}</button></h2>
          {isOpen(`d${d.id}`) && <div className="flex flex-col gap-1 border-t border-line p-2 sm:pl-6">{d.processes.length === 0 && <p className="p-2 text-muted">{t('inventory.noActivities')}</p>}{d.processes.map((p) => (
            <div key={p.id}><h3 className="text-[15px]!"><button type="button" aria-expanded={isOpen(`p${p.id}`)} onClick={() => flip(`p${p.id}`)} className="flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-left hover:bg-canvas">{isOpen(`p${p.id}`) ? <ChevronDown aria-hidden className="size-4" /> : <ChevronRight aria-hidden className="size-4" />}<span className="min-w-0 break-words">{p.name}</span><span className="text-sm font-normal text-muted">({p.activities.length})</span></button></h3>
              {isOpen(`p${p.id}`) && <Activities name={p.name} rows={p.activities} day={day} />}</div>
          ))}</div>}
        </section>
      ))}</div> : <Empty>{t(filtering ? 'ui.noResult' : 'inventory.empty')}</Empty>)}</Loaded>
    </Page>
  );
}
function Activities({ name, rows, day }: { name: string; rows: Row[]; day(d: string | null): string }) {
  const { t } = useI18n(), [page, setPage] = useState(1);
  return (
    <div className="flex flex-col gap-2 pb-3"><Table label={name}><thead><tr><th className="min-w-44">{t('inventory.activity')}</th><th>{t('ui.status')}</th><th className="min-w-56">{t('inventory.nature')}</th><th>{t('inventory.lastReview')}</th></tr></thead>
      <tbody>{rows.slice((page - 1) * 10, page * 10).map((a) => <tr key={a.id}><td><Link to={`/inventario/${a.id}`} className="font-bold">{a.name}</Link></td><td><ActivityChip status={a.status} /></td><td>{a.nature.length ? <span className="flex flex-wrap gap-1">{a.nature.map((n) => <span key={n.name} className={`rounded px-1.5 text-[13px] ${n.sensitive ? 'bg-red-soft font-bold text-red' : 'bg-canvas'}`}>{n.name}</span>)}{a.more > 0 && <span className="text-[13px]">+{a.more}</span>}</span> : t('inventory.noData')}</td><td className="whitespace-nowrap">{day(a.reviewedAt)}</td></tr>)}</tbody></Table>
      {rows.length > 10 && <Pager page={page} total={rows.length} onPage={setPage} />}</div>
  );
}

export interface Preview { digest: string; created: number; updated: number; unchanged: number; errors: { line: number; code: string; field?: string }[]; suggestions: { list: string; name: string }[]; processes?: { department: string; name: string }[] }
/** Importação em duas etapas: a prévia não grava nada. Serve para inventário, listas e departamentos. */
export function CsvImport({ base, template, onDone }: { base: string; template: string; onDone(): void }) {
  const { t } = useI18n(), manager = useMe().levels.admin === 2, [file, setFile] = useState<File | null>(null), [p, setP] = useState<Preview | null>(null), [page, setPage] = useState(1), { run, busy, error } = useAction(), { toast } = useFeedback(), n = p ? p.created + p.updated : 0;
  const check = (f: File) => run(async () => { setFile(f); setP(null); setPage(1); setP(await api.file<Preview>(`${base}/preview`, f, 'text/csv')); });
  const confirm = async () => { const ok = await run(async () => { const r = await api.file<{ imported?: number }>(`${base}/confirm?digest=${p!.digest}`, file!, 'text/csv'); toast(t('import.done', { n: r.imported ?? n })); }); if (ok) onDone(); };
  return (
    <div className="flex flex-col gap-4">
      <section className="card flex flex-col gap-3"><h2>{t('import.step1')}</h2><p>{t('import.templateText')}</p><div><Btn onClick={() => downloadUrl(template)}><Download aria-hidden className="size-4" />{t('import.template')}</Btn></div></section>
      <section className="card flex flex-col gap-3"><h2>{t('import.step2')}</h2><p className="text-muted">{t('import.limits')}</p>
        <label className="flex flex-col gap-1.5"><span className="font-bold">{t('import.file')}</span><input type="file" accept=".csv,text/csv" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) void check(f); e.target.value = ''; }} className="input" /></label>{file && <p className="text-sm">{t('import.selected', { name: file.name })}</p>}<ErrorNote error={error} /></section>
      {p && <section className="card flex flex-col gap-4" aria-live="polite"><h2>{t('import.step3')}</h2>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">{([['import.created', p.created], ['import.updated', p.updated], ['import.unchanged', p.unchanged], ['import.errors', p.errors.length]] as const).map(([k, v]) => <div key={k} className="rounded-md bg-canvas p-3"><dt className="text-sm">{t(k)}</dt><dd className={`text-2xl font-bold ${k === 'import.errors' && v ? 'text-red' : ''}`}>{v}</dd></div>)}</dl>
        {p.errors.length > 0 && <><Note tone="warn">{t('import.skipped')}</Note><Table label={t('import.errors')}><thead><tr><th>{t('import.line')}</th><th>{t('import.column')}</th><th className="min-w-56">{t('import.problem')}</th></tr></thead><tbody>{p.errors.slice((page - 1) * 10, page * 10).map((e, i) => <tr key={i}><td>{e.line}</td><td>{e.field ?? '—'}</td><td>{issueText(t, e.code)}</td></tr>)}</tbody></Table><Pager page={page} total={p.errors.length} onPage={setPage} /></>}
        {p.suggestions.length > 0 && <Note>{t('import.suggestions', { n: p.suggestions.length })} {p.suggestions.slice(0, 10).map((s) => s.name).join('; ')}{p.suggestions.length > 10 && ` (+${p.suggestions.length - 10})`}</Note>}
        {!!p.processes?.length && <Note tone="warn">{t('import.processes', { n: p.processes.length })} {p.processes.slice(0, 10).map((x) => `${x.name} (${x.department})`).join('; ')}{p.processes.length > 10 && ` (+${p.processes.length - 10})`}. {t(manager ? 'import.processesAdmin' : 'import.processesOthers')}</Note>}
        <div className="flex flex-wrap items-center gap-3"><Btn kind="primary" disabled={busy || !n} onClick={() => void confirm()}>{t('import.confirm', { n })}</Btn>{!n && <span className="text-sm text-muted">{t('import.nothing')}</span>}</div></section>}
    </div>
  );
}
export function ImportPage() {
  const { t } = useI18n(), go = useNavigate();
  return <Page title={t('import.title')} intro={t('import.intro')} back={{ to: '/inventario', label: t('module.inventory') }}><CsvImport base="/inventory/import" template="/api/inventory/import/template" onDone={() => void go('/inventario')} /></Page>;
}
