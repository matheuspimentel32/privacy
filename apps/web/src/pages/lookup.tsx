import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { type ActivityOptionField, type LookupColumn, LOOKUP_DIMENSIONS, type LookupDimension } from '@csd/shared';
import { query } from '../lib/api.js';
import { useLoad } from '../lib/hooks.js';
import { useI18n } from '../lib/i18n.js';
import { useMe } from '../lib/session.js';
import { Empty, Loaded, Page, Pager, Table } from '../ui/data.js';
import { Note } from '../ui/feedback.js';
import { Btn, Combo, Field, Select } from '../ui/form.js';
import { ExportButtons } from './inventory.js';

interface Count { id: number; name: string; count: number }
interface Result { dimension: LookupDimension; item: { id: number; name: string } | null; values: Count[]; total: number; summaries: { field: ActivityOptionField; items: Count[] }[]; columns: LookupColumn[]; sensitiveWithLegitimateInterest: number; rows: { id: number; department: string; process: string; name: string; cells: Record<string, string[]> }[] }

export function LookupPage() {
  const { t } = useI18n(), me = useMe(), [q, setQ] = useSearchParams(), dimension = LOOKUP_DIMENSIONS.find((d) => d === q.get('dimension')) ?? 'personalData', itemId = Number(q.get('itemId')) || undefined, page = Number(q.get('page')) || 1;
  const load = useLoad<Result>(`/lookup${query({ dimension, itemId, page })}`), go = (d: LookupDimension, i?: number, p?: number) => setQ(new URLSearchParams(query({ dimension: d, itemId: i, page: p }))), canOpen = me.levels.inventory > 0;
  return (
    <Page title={t('module.lookup')} intro={t('lookup.intro')} actions={me.caps.export && <ExportButtons path={(f) => `/lookup/export/${f}${query({ dimension, itemId })}`} />}>
      <Loaded load={load}>{(r) => <>
        <section className="card grid grid-cols-1 gap-4 sm:grid-cols-2"><Field label={t('lookup.dimension')}>{(p) => <Select {...p} value={dimension} onChange={(v) => v && go(v)} options={LOOKUP_DIMENSIONS.map((d) => ({ value: d, label: t(`dimension.${d}`) }))} />}</Field>
          <Field label={t('lookup.value')} hint={t('lookup.valueHint')}>{(p) => <Combo {...p} label={t('lookup.value')} single value={r.item ? [r.item] : []} options={r.values.map((v) => ({ id: v.id, name: v.name, description: t('lookup.activities', { n: v.count }) }))} onChange={(v) => go(dimension, v[0] && 'id' in v[0] ? v[0].id : undefined)} />}</Field></section>
        {r.sensitiveWithLegitimateInterest > 0 && <Note tone="warn">{t('lookup.legitimate', { n: r.sensitiveWithLegitimateInterest })}</Note>}
        {r.total ? <><div className="grid grid-cols-1 gap-3 md:grid-cols-2">{r.summaries.map((s) => <Summary key={`${s.field}${dimension}${itemId}`} title={t(`field.inventory.${s.field}`)} items={s.items} onPick={(LOOKUP_DIMENSIONS as readonly string[]).includes(s.field) ? (id) => go(s.field as LookupDimension, id) : undefined} />)}</div>
          <Table label={t('module.lookup')}><thead><tr><th>{t('ui.department')}</th><th>{t('inventory.process')}</th><th className="min-w-40">{t('inventory.activity')}</th>{r.columns.map((c) => <th key={c} className="min-w-40">{t(`field.inventory.${c}`)}</th>)}</tr></thead><tbody>{r.rows.map((a) => <tr key={a.id}><td>{a.department}</td><td>{a.process}</td><td>{canOpen ? <Link to={`/inventario/${a.id}`} className="font-bold">{a.name}</Link> : a.name}</td>{r.columns.map((c) => <td key={c}>{a.cells[c]?.join(', ') || '—'}</td>)}</tr>)}</tbody></Table>
          <Pager page={page} total={r.total} onPage={(p) => go(dimension, itemId, p)} /></> : <Empty>{t('lookup.empty')}</Empty>}
      </>}</Loaded>
    </Page>
  );
}
function Summary({ title, items, onPick }: { title: string; items: Count[]; onPick: ((id: number) => void) | undefined }) {
  const { t } = useI18n(), [n, setN] = useState(10), body = (i: Count) => <span className="flex w-full justify-between gap-3"><span className="min-w-0 break-words">{i.name}</span><b>{i.count}</b></span>;
  return (
    <section className="card"><h2 className="mb-2">{title}</h2>{items.length ? <ul>{items.slice(0, n).map((i) => <li key={i.id} className="border-t border-line">{onPick ? <button type="button" onClick={() => onPick(i.id)} className="flex min-h-11 w-full items-center px-1 text-left text-link hover:bg-canvas">{body(i)}</button> : <div className="flex min-h-11 items-center px-1">{body(i)}</div>}</li>)}</ul> : <p className="text-muted">—</p>}{items.length > n && <Btn kind="link" onClick={() => setN(n + 10)}>{t('ui.showMore')}</Btn>}</section>
  );
}
