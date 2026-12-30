import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Plus } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { DPIA_FILTERS, DPIA_SORT, type DpiaDisplayStatus, type RiskMatrix, textOn } from '@csd/shared';
import { query } from '../lib/api.js';
import { useDebounced, useLoad } from '../lib/hooks.js';
import { useI18n } from '../lib/i18n.js';
import { useMe } from '../lib/session.js';
import { Chip, DpiaChip, Empty, Loaded, Page, Pager, Risk, Table } from '../ui/data.js';
import { Btn, btnClass, Select, Text } from '../ui/form.js';

interface Badge { level: number; name: string; color: string }
interface Item { id: number; processName: string; activityName: string; sensitive: boolean; startDate: string | null; inherent: Badge | null; residual: Badge | null; linked: boolean; stalledDays: number | null; status: DpiaDisplayStatus; withoutAcceptance: boolean; reassessOn: string | null; assessedAt: string | null; expired: boolean; can: { edit: boolean; decide: boolean; analyze: boolean; accept: boolean } }
interface List { total: number; items: Item[]; levels: number[]; pending: number; processes: string[]; matrix: RiskMatrix }
const HEAD = { name: 'dpia.name', nature: 'dpia.nature', startDate: 'dpia.start', inherent: 'field.dpia.inherentRisk', residual: 'field.dpia.residualRisk', status: 'ui.status', assessedAt: 'dpia.assessed' } as const, ORDER = ['name', 'nature', 'startDate', 'inherent', 'residual', 'status', 'assessedAt'] as const;
const FILTERS = ['process', 'inherent', 'residual', 'highResidual', 'status', 'nature', 'q'] as const;

export function DpiaListPage() {
  const { t, day } = useI18n(), me = useMe(), [sp, setSp] = useSearchParams(), g = (k: string) => sp.get(k) ?? '', [text, setText] = useState(g('q')), typed = useDebounced(text.trim());
  const sort = DPIA_SORT.find((s) => s === g('sort')) ?? 'startDate', dir = g('dir') === 'asc' ? 'asc' : 'desc', page = Number(g('page')) || 1;
  const put = (o: Record<string, string | number | null>) => setSp((cur) => { const n = new URLSearchParams(cur); for (const [k, v] of Object.entries({ page: null, ...o })) if (v === null || v === '') n.delete(k); else n.set(k, String(v)); return n; }, { replace: true });
  useEffect(() => { setSp((cur) => { if ((cur.get('q') ?? '') === typed) return cur; const n = new URLSearchParams(cur); if (typed) n.set('q', typed); else n.delete('q'); n.delete('page'); return n; }, { replace: true }); }, [typed, setSp]);
  const load = useLoad<List>(`/dpias${query({ ...Object.fromEntries(FILTERS.map((k) => [k, g(k)])), sort, dir, page })}`), filtered = FILTERS.some((k) => g(k));
  return (
    <Page title={t('module.dpia')} intro={t('dpia.intro')} actions={me.levels.dpia === 2 && <Link to="/dpias/novo" className={btnClass('primary')}><Plus aria-hidden className="size-4" />{t('dpia.new')}</Link>}>
      <Loaded load={load}>{(d) => {
        const levels = d.matrix.levels.map((l, i) => ({ value: String(i + 1), label: l.name })), pick = (k: string, label: string, empty: string, options: { value: string; label: string }[]) => <Select aria-label={label} value={g(k)} empty={empty} onChange={(v) => put({ [k]: v })} options={options} className="sm:w-auto!" />;
        return <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">{d.matrix.levels.map((l, i) => { const on = g('residual') === String(i + 1); return <button key={i} type="button" aria-pressed={on} onClick={() => put({ residual: on ? null : i + 1, highResidual: null })} className={`rounded-lg border bg-surface p-3 text-left hover:border-brand ${on ? 'border-2 border-brand' : 'border-line'}`}><b className="block text-2xl">{d.levels[i]}</b><span className="mt-1 inline-block rounded px-2 text-[13px] font-bold" style={{ backgroundColor: l.color, color: textOn(l.color) }}>{l.name}</span></button>; })}
            <button type="button" aria-pressed={g('status') === 'PENDING'} onClick={() => put({ status: g('status') === 'PENDING' ? null : 'PENDING' })} className={`rounded-lg border bg-surface p-3 text-left hover:border-brand ${g('status') === 'PENDING' ? 'border-2 border-brand' : 'border-line'}`}><b className="block text-2xl">{d.pending}</b>{t('status.dpia.PENDING')}</button></div>
          <div className="flex flex-wrap gap-2"><Text aria-label={t('dpia.search')} placeholder={t('dpia.search')} value={text} onChange={setText} max={120} className="sm:max-w-64" />
            {pick('process', t('field.dpia.processName'), t('dpia.anyProcess'), d.processes.map((p) => ({ value: p, label: p })))}{pick('inherent', t('field.dpia.inherentRisk'), t('dpia.anyInherent'), levels)}{pick('residual', t('field.dpia.residualRisk'), t('dpia.anyResidual'), levels)}{pick('status', t('ui.status'), t('dpia.anyStatus'), DPIA_FILTERS.map((s) => ({ value: s, label: t(`status.dpia.${s}`) })))}{pick('nature', t('dpia.nature'), t('dpia.anyNature'), [{ value: 'personal', label: t('dpia.personal') }, { value: 'sensitive', label: t('dpia.sensitive') }])}
            {filtered && <Btn kind="link" onClick={() => { setText(''); setSp({}); }}>{t('ui.clearFilters')}</Btn>}</div>
          {g('highResidual') && <p>{t('dpia.highFilter')}</p>}
          {d.items.length ? <><Table label={t('module.dpia')}><thead><tr>{ORDER.map((k) => <th key={k} aria-sort={sort === k ? (dir === 'asc' ? 'ascending' : 'descending') : undefined} className={k === 'name' ? 'min-w-52' : ''}><button type="button" onClick={() => put({ sort: k, dir: sort === k && dir === 'desc' ? 'asc' : 'desc' })} className="inline-flex min-h-8 items-center gap-1 text-left font-bold">{t(HEAD[k])}{sort === k && (dir === 'asc' ? <ArrowUp aria-hidden className="size-4 shrink-0" /> : <ArrowDown aria-hidden className="size-4 shrink-0" />)}</button></th>)}<th>{t('ui.action')}</th></tr></thead>
            <tbody>{d.items.map((x) => { const p = ['DRAFT', 'PENDING', 'RETURNED', 'CANCELED'].includes(x.status); return <tr key={x.id}><td><Link to={`/dpias/${x.id}`} className="font-bold">{x.activityName}</Link><span className="block text-muted">{x.processName}</span>{!x.linked && <Chip tone="warn">{t('dpia.unlinked')}</Chip>}</td><td>{x.sensitive ? <b className="text-red">{t('dpia.sensitive')}</b> : t('dpia.personal')}</td><td className="whitespace-nowrap">{x.startDate ? day(x.startDate) : '—'}</td><td>{x.inherent ? <Risk {...x.inherent} proposed={p} /> : '—'}</td><td>{x.residual ? <Risk {...x.residual} proposed={p} /> : '—'}</td><td><DpiaChip status={x.status} />{x.withoutAcceptance && <span className="mt-1 block"><Chip tone="warn">{t('risk.without')}</Chip></span>}{x.reassessOn && <span className="mt-1 block text-sm">{t('risk.until', { day: day(x.reassessOn) })}</span>}{x.stalledDays !== null && <span className="mt-1 block"><Chip tone="bad">{t('dpia.stalled', { days: x.stalledDays })}</Chip></span>}</td><td className="whitespace-nowrap">{day(x.assessedAt)}{x.expired && <span className="block"><Chip tone="bad">{t('dpia.expired')}</Chip></span>}</td>
              <td><Link to={x.can.edit && !x.can.decide ? `/dpias/${x.id}/editar` : `/dpias/${x.id}`} className="inline-flex min-h-8 items-center">{t(x.can.decide || x.can.analyze || x.can.accept ? 'dpia.assess' : x.can.edit ? (x.status === 'DRAFT' ? 'dpia.fill' : x.status === 'RETURNED' ? 'dpia.fix' : 'dpia.reassess') : 'ui.open')}</Link></td></tr>; })}</tbody></Table><Pager page={page} total={d.total} onPage={(p) => put({ page: p })} /></> : <Empty>{t(filtered ? 'ui.noResult' : 'dpia.empty')}</Empty>}
        </>;
      }}</Loaded>
    </Page>
  );
}
