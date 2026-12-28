import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { isMessageKey } from '@csd/shared';
import { api, exportFile, query } from '../../lib/api.js';
import { useLoad } from '../../lib/hooks.js';
import { type T, useI18n } from '../../lib/i18n.js';
import { useMe } from '../../lib/session.js';
import { Chip, Empty, Facts, Loaded, Page, Pager, Table } from '../../ui/data.js';
import { Dialog, ErrorNote, Note, useAction } from '../../ui/feedback.js';
import { Btn, Field, Select, Text } from '../../ui/form.js';
import { back, ReauthBar } from './common.js';

type Json = Record<string, unknown> | null;
interface Event { id: string; timestampUtc: string; actorUserId: number | null; actorName: string | null; actorType: string; actorRoles: string[]; authMethod: string | null; ip: string | null; method: string | null; route: string | null; correlationId: string | null; module: string; action: string; entityType: string | null; entityId: string | null; before: Json; after: Json; result: 'success' | 'denied' | 'error'; reason: string | null; severity: number; hash: string }
interface Result { total: number; items: Event[]; actions: string[]; modules: string[]; chain: { ok: boolean; at: string } | null }
const label = (t: T, prefix: string, v: string): string => { const k = `${prefix}.${v}`; return isMessageKey(k) ? t(k) : v; };
const show = (v: unknown): string => (v === null || v === undefined || v === '' ? '—' : typeof v === 'string' ? v : JSON.stringify(v));
const EMPTY = { from: '', to: '', actor: '', module: '', action: '', result: '', severity: '', q: '' };

export function AuditPage() {
  const { t, time } = useI18n(), me = useMe(), [sp, setSp] = useSearchParams(), cur = Object.fromEntries(Object.keys(EMPTY).map((k) => [k, sp.get(k) ?? ''])) as typeof EMPTY, page = Number(sp.get('page')) || 1, [f, setF] = useState(cur), [open, setOpen] = useState<Event | null>(null), { run, busy, error } = useAction();
  const load = useLoad<Result>(`/audit${query({ ...cur, page })}`), put = (o: Partial<typeof EMPTY>) => setF({ ...f, ...o }), who = (e: Event) => e.actorName ?? label(t, 'audit.actor', e.actorType);
  const [chain, setChain] = useState<{ ok: boolean; checked: number; brokenAt: string | null } | null>(null);
  return (
    <Page title={t('module.audit')} intro={t('audit.intro')} back={back(t('module.admin'))} actions={<><Btn disabled={busy} onClick={() => void run(async () => { setChain(await api.post('/audit/verify')); load.reload(); })}>{t('audit.verify')}</Btn>{me.caps.export && <Btn disabled={busy} onClick={() => void run(() => exportFile(`/audit/export${query(cur)}`), t('ui.exported'))}>{t('ui.exportCsv')}</Btn>}</>}>
      {me.levels.admin === 2 && me.caps.export && <ReauthBar />}<ErrorNote error={error} />{chain && <Note role="status" tone={chain.ok ? 'ok' : 'error'}>{chain.ok ? t('audit.chainOk', { n: chain.checked }) : t('audit.chainBroken', { id: chain.brokenAt ?? '' })}</Note>}
      <form onSubmit={(e) => { e.preventDefault(); setSp(new URLSearchParams(query(f))); }} className="card grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label={t('audit.from')}>{(p) => <Text {...p} type="date" value={f.from} onChange={(from) => put({ from })} />}</Field><Field label={t('audit.to')}>{(p) => <Text {...p} type="date" value={f.to} onChange={(to) => put({ to })} />}</Field><Field label={t('audit.who')}>{(p) => <Text {...p} value={f.actor} max={100} onChange={(actor) => put({ actor })} />}</Field><Field label={t('audit.search')}>{(p) => <Text {...p} value={f.q} max={120} onChange={(q) => put({ q })} />}</Field>
        <Field label={t('audit.module')}>{(p) => <Select {...p} value={f.module} empty={t('audit.any')} onChange={(module) => put({ module })} options={(load.data?.modules ?? []).map((v) => ({ value: v, label: label(t, 'audit.module', v) }))} />}</Field><Field label={t('ui.action')}>{(p) => <Select {...p} value={f.action} empty={t('audit.any')} onChange={(action) => put({ action })} options={(load.data?.actions ?? []).map((v) => ({ value: v, label: label(t, 'audit.action', v) }))} />}</Field>
        <Field label={t('audit.result')}>{(p) => <Select {...p} value={f.result} empty={t('audit.any')} onChange={(result) => put({ result })} options={(['success', 'denied', 'error'] as const).map((v) => ({ value: v, label: t(`audit.result.${v}`) }))} />}</Field><Field label={t('audit.severity')}>{(p) => <Select {...p} value={f.severity} empty={t('audit.any')} onChange={(severity) => put({ severity })} options={(['critical', 'attention', 'info'] as const).map((v) => ({ value: v, label: t(`audit.severity.${v}`) }))} />}</Field>
        <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-4"><Btn type="submit" kind="primary">{t('audit.filter')}</Btn><Btn kind="link" onClick={() => { setF(EMPTY); setSp({}); }}>{t('ui.clearFilters')}</Btn></div></form>
      <Loaded load={load}>{(d) => <>{d.chain && <p className="text-sm text-muted">{t(d.chain.ok ? 'audit.lastOk' : 'audit.lastBroken', { at: time(d.chain.at) })}</p>}{d.items.length ? <><Table label={t('module.audit')}><thead><tr><th>{t('audit.when')}</th><th className="min-w-36">{t('audit.who')}</th><th className="min-w-44">{t('ui.action')}</th><th>{t('audit.module')}</th><th>{t('audit.result')}</th><th>{t('audit.severity')}</th><th>{t('audit.ip')}</th></tr></thead>
        <tbody>{d.items.map((e) => <tr key={e.id}><td className="whitespace-nowrap">{time(e.timestampUtc)}</td><td>{who(e)}</td><td><Btn kind="link" className="px-0! text-left" onClick={() => setOpen(e)}>{label(t, 'audit.action', e.action)}</Btn></td><td>{label(t, 'audit.module', e.module)}</td><td><Chip tone={e.result === 'success' ? 'ok' : e.result === 'denied' ? 'warn' : 'bad'}>{t(`audit.result.${e.result}`)}</Chip></td><td>{t(`audit.severity.${e.severity >= 7 ? 'critical' : e.severity >= 5 ? 'attention' : 'info'}`)}</td><td>{e.ip ?? '—'}</td></tr>)}</tbody></Table><Pager page={page} total={d.total} onPage={(p) => setSp(new URLSearchParams(query({ ...cur, page: p })))} /></> : <Empty>{t('ui.noResult')}</Empty>}</>}</Loaded>
      <Dialog title={open ? label(t, 'audit.action', open.action) : ''} open={!!open} onClose={() => setOpen(null)}>{open && <><Facts items={[[t('audit.when'), time(open.timestampUtc)], [t('audit.who'), who(open)], [t('audit.roles'), open.actorRoles.join(', ')], [t('audit.method'), open.authMethod], [t('audit.ip'), open.ip], [t('audit.route'), open.route && `${open.method ?? ''} ${open.route}`], [t('audit.entity'), open.entityType && `${open.entityType} ${open.entityId ?? ''}`], [t('audit.reason'), open.reason], [t('audit.correlation'), open.correlationId], [t('audit.hash'), <code key="h" className="break-all text-xs">{open.hash}</code>]]} />
        {(open.before || open.after) && <Table label={t('audit.changes')}><thead><tr><th>{t('settings.field')}</th><th>{t('audit.before')}</th><th>{t('audit.after')}</th></tr></thead><tbody>{[...new Set([...Object.keys(open.before ?? {}), ...Object.keys(open.after ?? {})])].map((k) => <tr key={k}><td>{k}</td><td className="break-words">{show(open.before?.[k])}</td><td className="break-words">{show(open.after?.[k])}</td></tr>)}</tbody></Table>}</>}</Dialog></Page>
  );
}
