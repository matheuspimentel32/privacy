import { useState } from 'react';
import { Copy, Plus } from 'lucide-react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { containsHolderData, hasPlaceholder, type RequestStatus, today } from '@csd/shared';
import { api, query } from '../lib/api.js';
import { useDraft, useLeaveGuard, useLoad } from '../lib/hooks.js';
import { useI18n } from '../lib/i18n.js';
import { useMe, useSession } from '../lib/session.js';
import { Chip, Empty, Facts, Loaded, Page, Pager, RequestChip, Table, Tabs } from '../ui/data.js';
import { Dialog, ErrorNote, issueOf, Note, useAction, useFeedback } from '../ui/feedback.js';
import { Area, Btn, Choice, Field, Select, Text } from '../ui/form.js';
import { CustomFields, customInput, type CustomRow, type CustomState, customText, type FormData, helpOf, labelOf, LeaveDialog } from './shared-form.js';

interface Item { id: number; protocol: string; holderName: string | null; nature: string; status: RequestStatus; dueDate: string; daysLeft: number | null }
interface Detail extends Item {
  version: number; holderEmail: string | null; holderUntil: string | null; officerEmails: string[]; link: { id: number; name: string }; channel: string; receivedAt: string; description: string; evidenceRef: string; alertDays: number; identity: { at: string; by: string | null } | null; requireIdentity: boolean; custom: CustomRow[];
  interactions: { kind: 'CREATED' | 'IDENTITY_CONFIRMED' | 'COMPANY_REPLY' | 'HOLDER_STATEMENT' | 'HOLDER_UPDATED' | 'HOLDER_REMOVED' | 'REOPENED' | 'CLOSED'; text: string; evidenceRef: string; at: string; by: string | null }[];
  locate: { systems: { id: number; name: string; count: number }[]; activities: { id: number; name: string; process: string }[]; departments: string[] }; template: string; can: { edit: boolean; editHolder: boolean; confirmIdentity: boolean; reply: boolean; close: boolean };
}
function Due({ item, alertDays }: { item: Item; alertDays: number }) {
  const { t, day } = useI18n(), n = item.daysLeft;
  return <span className="inline-flex flex-wrap items-center gap-2"><span className="whitespace-nowrap">{day(item.dueDate)}</span>{n !== null && (n < 0 ? <Chip tone="bad">{t('requests.late', { n: -n })}</Chip> : n === 0 ? <Chip tone="bad">{t('requests.today')}</Chip> : <Chip tone={n <= alertDays ? 'warn' : 'off'}>{t('requests.left', { n })}</Chip>)}</span>;
}
export function RequestListPage() {
  const { t } = useI18n(), me = useMe(), [sp, setSp] = useSearchParams(), filter = (['open', 'done', 'all'] as const).find((f) => f === sp.get('filter')) ?? 'open', due = sp.get('due') === '1', page = Number(sp.get('page')) || 1;
  const load = useLoad<{ total: number; alertDays: number; items: Item[] }>(`/requests${query({ filter, due: due && 1, page })}`);
  return (
    <Page title={t('module.requests')} intro={t('requests.intro')} actions={me.levels.requests === 2 && <Link to="/titulares/nova" className="inline-flex min-h-11 items-center gap-2 rounded-md bg-navy px-4 font-bold text-white no-underline hover:bg-navy-2"><Plus aria-hidden className="size-4" />{t('requests.new')}</Link>}>
      <Tabs value={filter} onChange={(f) => setSp({ filter: f })} tabs={[{ value: 'open', label: t('requests.open') }, { value: 'done', label: t('requests.done') }, { value: 'all', label: t('requests.all') }]} />
      {due && <p className="flex flex-wrap items-center gap-2">{t('requests.dueFilter')}<Btn kind="link" onClick={() => setSp({})}>{t('ui.clearFilters')}</Btn></p>}
      <Loaded load={load}>{(d) => (d.items.length ? <><Table label={t('module.requests')}><thead><tr><th>{t('requests.protocol')}</th><th className="min-w-52">{t('requests.nature')}</th><th className="min-w-52">{t('requests.holder')}</th><th>{t('ui.status')}</th><th>{t('requests.deadline')}</th></tr></thead><tbody>{d.items.map((r) => <tr key={r.id}><td><Link to={`/titulares/${r.id}`} className="whitespace-nowrap font-bold">{r.protocol}</Link></td><td>{r.nature}</td><td className="break-words">{r.holderName || <span className="text-muted">{t(r.holderName === null ? 'requests.holderHidden' : 'requests.holderNone')}</span>}</td><td><RequestChip status={r.status} /></td><td><Due item={r} alertDays={d.alertDays} /></td></tr>)}</tbody></Table><Pager page={page} total={d.total} onPage={(p) => setSp(new URLSearchParams(query({ filter, due: due && 1, page: p })))} /></> : <Empty>{t(filter === 'open' ? 'requests.emptyOpen' : 'requests.empty')}</Empty>)}</Loaded>
    </Page>
  );
}
interface State { holderName: string; holderEmail: string; linkId: string; natureId: string; channelId: string; receivedAt: string; description: string; evidenceRef: string; custom: CustomState }
export function RequestFormPage() { const form = useLoad<FormData>('/requests/form'); return <Loaded load={form}>{(f) => <NewRequest form={f} />}</Loaded>; }
function NewRequest({ form }: { form: FormData }) {
  const { t } = useI18n(), go = useNavigate(), cfg = form.config, [key] = useState(() => crypto.randomUUID()), { run, busy, error, issues } = useAction(), [tried, setTried] = useState(false);
  const [s, set, draft] = useDraft<State>('request.new', () => ({ holderName: '', holderEmail: '', linkId: '', natureId: '', channelId: '', receivedAt: today(), description: '', evidenceRef: '', custom: {} })), blocker = useLeaveGuard(draft.dirty), put = (o: Partial<State>) => set((x) => ({ ...x, ...o }));
  const local = [...(['holderName', 'description', 'evidenceRef'] as const).filter((f) => containsHolderData(s[f])).map((field) => ({ field, code: 'HOLDER_DATA' })), ...cfg.custom.filter((c) => c.active && typeof s.custom[String(c.id)] === 'string' && containsHolderData(s.custom[String(c.id)] as string)).map((c) => ({ field: `custom:${c.id}`, code: 'HOLDER_DATA' })), ...(s.receivedAt > today() ? [{ field: 'receivedAt', code: 'INVALID' }] : [])];
  const empty = [...(['holderName', 'holderEmail', 'linkId', 'natureId', 'channelId', 'receivedAt', 'description'] as const).filter((f) => !s[f].trim()).map((field) => ({ field, code: 'REQUIRED' })), ...cfg.custom.filter((c) => c.active && c.required && !s.custom[String(c.id)]?.length).map((c) => ({ field: `custom:${c.id}`, code: 'REQUIRED' }))];
  const all = [...local, ...(tried ? empty : []), ...issues], f = (k: string, input = k) => ({ label: labelOf(t, cfg, 'requests', k), help: helpOf(t, cfg, 'requests', k), required: k !== 'evidenceRef', error: issueOf(t, all, input) });
  const save = async () => {
    setTried(true); if (local.length || empty.length) return;
    let to = 0; const ok = await run(async () => { to = (await api.post<{ id: number }>('/requests', { ...s, linkId: Number(s.linkId), natureId: Number(s.natureId), channelId: Number(s.channelId), custom: customInput(s.custom, cfg) }, { 'Idempotency-Key': key })).id; draft.clean(); }, t('requests.saved'));
    if (ok) setTimeout(() => void go(`/titulares/${to}`), 0);
  };
  const pick = (k: 'link' | 'nature' | 'channel', list: string) => { const id = `${k}Id` as const; return <Field {...f(k, id)} hint={form.lists[list]?.length ? undefined : t('ui.emptyList')}>{(p) => <Select {...p} value={s[id]} empty={t('ui.select')} onChange={(v) => put({ [id]: v })} options={(form.lists[list] ?? []).map((o) => ({ value: String(o.id), label: o.name }))} />}</Field>; };
  return (
    <Page title={t('requests.new')} back={{ to: '/titulares', label: t('module.requests') }}><LeaveDialog blocker={blocker} />{draft.restored && <Note tone="ok" role="status">{t('draft.restored')}</Note>}<Note>{t('requests.noHolderData')}</Note>
      <section className="card flex flex-col gap-5"><div className="grid grid-cols-1 gap-5 md:grid-cols-2"><Field {...f('holderName')}>{(p) => <Text {...p} value={s.holderName} max={120} autoComplete="off" onChange={(holderName) => put({ holderName })} />}</Field><Field {...f('holderEmail')}>{(p) => <Text {...p} type="email" value={s.holderEmail} max={254} autoComplete="off" onChange={(holderEmail) => put({ holderEmail })} />}</Field>{pick('link', 'subjects')}{pick('nature', 'requestNatures')}{pick('channel', 'requestChannels')}<Field {...f('receivedAt')}>{(p) => <input {...p} required={undefined} aria-required type="date" max={today()} value={s.receivedAt} onChange={(e) => put({ receivedAt: e.target.value })} className="input" />}</Field></div>
        <Field {...f('description')} hint={t('requests.descriptionHint')}>{(p) => <Area {...p} value={s.description} max={2000} rows={5} onChange={(description) => put({ description })} />}</Field><Field {...f('evidenceRef')}>{(p) => <Text {...p} value={s.evidenceRef} max={200} placeholder={t('requests.evidenceExample')} onChange={(evidenceRef) => put({ evidenceRef })} />}</Field>
        <CustomFields form={form} step={0} value={s.custom} onChange={(custom) => put({ custom })} issues={all} /></section>
      <ErrorNote error={error} /><div className="flex flex-wrap gap-2"><Btn kind="primary" disabled={busy} onClick={() => void save()}>{t('requests.save')}</Btn><Btn onClick={() => void go('/titulares')}>{t('ui.leave')}</Btn></div></Page>
  );
}
export function RequestDetailPage() {
  const { id } = useParams(), { t, day, time } = useI18n(), load = useLoad<Detail>(`/requests/${id}`), form = useLoad<FormData>('/requests/form'), { confirm } = useFeedback(), { run, busy, error } = useAction(), { refreshCounters } = useSession(), me = useMe();
  const after = () => { load.reload(); refreshCounters(); };
  return (
    <Loaded load={load}>{(r) => {
      const act = async (path: 'identity' | 'close', ok: 'requests.identityDone' | 'requests.closed') => { if (path === 'close' && !(await confirm({ title: t('requests.close'), text: t('requests.closeText'), action: t('requests.close') }))) return; if (await run(() => api.post(`/requests/${r.id}/${path}`, { version: r.version }), t(ok))) after(); };
      return (
        <Page title={r.protocol} intro={r.nature} back={{ to: '/titulares', label: t('module.requests') }} actions={r.can.close && <Btn disabled={busy} onClick={() => void act('close', 'requests.closed')}>{t('requests.close')}</Btn>}><ErrorNote error={error} />
          <section className="card flex flex-col gap-4"><div className="flex flex-wrap items-center gap-3"><RequestChip status={r.status} /><span>{t('requests.deadline')}: <Due item={r} alertDays={r.alertDays} /></span></div>
            <Facts items={[[t('field.requests.holderName'), r.holderName === null ? t('requests.holderHidden') : r.holderName || t('requests.holderNone')], [t('field.requests.holderEmail'), r.holderEmail === null ? t('requests.holderHidden') : r.holderEmail || t('requests.holderNone')], ...(r.holderUntil ? [[t('requests.holderUntil'), day(r.holderUntil)] as [string, string]] : []), [t('field.requests.link'), r.link.name], [t('field.requests.channel'), r.channel], [t('field.requests.receivedAt'), day(r.receivedAt)], [t('field.requests.evidenceRef'), r.evidenceRef], [t('requests.identity'), r.identity ? t('requests.identityBy', { name: r.identity.by ?? t('ui.unknown'), at: time(r.identity.at) }) : t('requests.identityPending')], ...(form.data?.config.custom ?? []).filter((c) => customText(r.custom, c.id)).map((c): [string, string] => [c.name, customText(r.custom, c.id)])]} />
            {(r.holderEmail || r.can.editHolder) && <HolderActions key={r.version} r={r} onDone={after} />}<div><h3>{t('field.requests.description')}</h3><p className="whitespace-pre-wrap break-words">{r.description}</p></div></section>
          {r.can.confirmIdentity && <section className="card flex flex-col gap-3 border-l-4 border-l-green"><h2>{t('requests.identity')}</h2><p>{t('requests.identityText')}</p><div><Btn kind="primary" disabled={busy} onClick={() => void act('identity', 'requests.identityDone')}>{t('requests.confirmIdentity')}</Btn></div></section>}
          <section className="card flex flex-col gap-3"><h2>{t('requests.locate')}</h2><p className="text-muted">{t('requests.locateText', { link: r.link.name })}</p>{r.locate.activities.length ? <div className="grid grid-cols-1 gap-4 md:grid-cols-3"><div><h3>{t('requests.systems')}</h3><ul className="list-disc pl-5">{r.locate.systems.map((s) => <li key={s.id}>{s.name} ({s.count})</li>)}</ul></div><div><h3>{t('requests.activities')}</h3><ul className="list-disc pl-5">{r.locate.activities.map((a) => <li key={a.id}>{me.levels.inventory ? <Link to={`/inventario/${a.id}`}>{a.name}</Link> : a.name} ({a.process})</li>)}</ul></div><div><h3>{t('requests.departments')}</h3><ul className="list-disc pl-5">{r.locate.departments.map((d) => <li key={d}>{d}</li>)}</ul></div></div> : <p>{t('requests.locateEmpty')}</p>}</section>
          {r.can.edit && <Interact key={r.version} r={r} onDone={after} />}
          <section className="card"><h2 className="mb-3">{t('ui.history')}</h2><ol className="flex flex-col gap-3">{[...r.interactions].reverse().map((i, n) => <li key={n} className={`border-l-4 pl-3 ${i.kind === 'COMPANY_REPLY' ? 'border-green' : i.kind === 'HOLDER_STATEMENT' ? 'border-blue' : 'border-line'}`}><b>{t(`interaction.${i.kind}`)}</b><span className="block text-sm text-muted">{time(i.at)}, {i.by ?? t(i.kind === 'HOLDER_REMOVED' ? 'audit.actor.system' : 'ui.unknown')}</span>{i.text && <p className="mt-1 whitespace-pre-wrap break-words">{i.text}</p>}{i.evidenceRef && <p className="text-sm">{t('field.requests.evidenceRef')}: {i.evidenceRef}</p>}</li>)}</ol></section>
        </Page>
      );
    }}</Loaded>
  );
}
/** Copiar o endereço para a resposta e corrigir o que foi digitado errado. */
function HolderActions({ r, onDone }: { r: Detail; onDone(): void }) {
  const { t } = useI18n(), { toast } = useFeedback(), { run, busy, error, issues, clear } = useAction(), [d, set] = useState<{ holderName: string; holderEmail: string } | null>(null), close = () => { set(null); clear(); };
  const save = async () => { if (d && (await run(() => api.put(`/requests/${r.id}/holder`, { ...d, version: r.version }), t('requests.holderSaved')))) onDone(); };
  return (
    <div className="flex flex-wrap gap-2">{r.holderEmail && <Btn onClick={() => void navigator.clipboard.writeText(r.holderEmail ?? '').then(() => toast(t('requests.emailCopied')), () => toast(t('requests.copyFailed')))}><Copy aria-hidden className="size-4" />{t('requests.copyEmail')}</Btn>}
      {r.can.editHolder && <Btn onClick={() => set({ holderName: r.holderName ?? '', holderEmail: r.holderEmail ?? '' })}>{t('requests.holderEdit')}</Btn>}
      <Dialog title={t('requests.holderEdit')} open={!!d} onClose={close}>{d && <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void save(); }}><ErrorNote error={error} />
        <Field label={t('field.requests.holderName')} required error={issueOf(t, issues, 'holderName')}>{(p) => <Text {...p} value={d.holderName} max={120} autoComplete="off" onChange={(holderName) => set({ ...d, holderName })} />}</Field><Field label={t('field.requests.holderEmail')} required error={issueOf(t, issues, 'holderEmail')}>{(p) => <Text {...p} type="email" value={d.holderEmail} max={254} autoComplete="off" onChange={(holderEmail) => set({ ...d, holderEmail })} />}</Field>
        {r.identity && <Note tone="warn">{t('requests.holderReset')}</Note>}<div className="flex justify-end"><Btn type="submit" kind="primary" disabled={busy || !d.holderName.trim() || !d.holderEmail.trim()}>{t('ui.save')}</Btn></div></form>}</Dialog></div>
  );
}
type Kind = 'COMPANY_REPLY' | 'HOLDER_STATEMENT';
function Interact({ r, onDone }: { r: Detail; onDone(): void }) {
  const { t } = useI18n(), { toast } = useFeedback(), { run, busy, error, issues } = useAction(), first: Kind = r.can.reply && r.status !== 'ANSWERED' && r.status !== 'CLOSED' ? 'COMPANY_REPLY' : 'HOLDER_STATEMENT';
  const [s, set, draft] = useDraft(`interaction.${r.id}.${r.version}`, () => ({ kind: first, text: first === 'COMPANY_REPLY' ? r.template : '', evidenceRef: '' })), blocker = useLeaveGuard(draft.dirty), reply = s.kind === 'COMPANY_REPLY', pending = reply && hasPlaceholder(s.text);
  const local = [...(['text', 'evidenceRef'] as const).filter((f) => containsHolderData(s[f], r.officerEmails)).map((field) => ({ field, code: 'HOLDER_DATA' })), ...(pending ? [{ field: 'text', code: 'PLACEHOLDER' }] : [])], done = r.status === 'ANSWERED' || r.status === 'CLOSED';
  // O modelo só entra onde a pessoa ainda não escreveu.
  const change = (kind: Kind) => set((x) => ({ ...x, kind, text: kind === 'COMPANY_REPLY' ? (x.text.trim() ? x.text : r.template) : x.text === r.template ? '' : x.text }));
  const save = async () => { if (await run(async () => { await api.post(`/requests/${r.id}/interactions`, { kind: s.kind, text: s.text, evidenceRef: s.evidenceRef, version: r.version }); draft.clean(); }, t('requests.interactionSaved'))) onDone(); };
  return (
    <section className="card flex flex-col gap-4"><LeaveDialog blocker={blocker} /><h2>{t('requests.interaction')}</h2>{draft.restored && <Note tone="ok" role="status">{t('draft.restored')}</Note>}
      <Field group label={t('requests.kind')}>{() => <Choice<Kind> value={s.kind} onChange={change} options={[...(r.can.reply ? [{ value: 'COMPANY_REPLY' as const, label: t('requests.reply'), help: t('requests.replyHelp') }] : []), { value: 'HOLDER_STATEMENT', label: t('requests.statement'), help: t('requests.statementHelp') }]} />}</Field>
      {!r.can.reply && <Note>{t('error.IDENTITY_REQUIRED')}</Note>}{!reply && done && <Note tone="warn">{t('requests.reopenWarn')}</Note>}{reply && <Note>{t('requests.replyNote')}</Note>}<ErrorNote error={error} />
      <Field label={t(reply ? 'requests.replyText' : 'requests.statementText')} required error={issueOf(t, [...local, ...issues], 'text')}>{(p) => <Area {...p} value={s.text} max={4000} rows={reply ? 14 : 5} onChange={(text) => set((x) => ({ ...x, text }))} />}</Field>
      <Field label={t('field.requests.evidenceRef')} error={issueOf(t, [...local, ...issues], 'evidenceRef')}>{(p) => <Text {...p} value={s.evidenceRef} max={200} placeholder={t('requests.evidenceExample')} onChange={(evidenceRef) => set((x) => ({ ...x, evidenceRef }))} />}</Field>
      <div className="flex flex-wrap gap-2"><Btn kind="primary" disabled={busy || !s.text.trim() || local.length > 0} onClick={() => void save()}>{t('requests.record')}</Btn>{reply && <Btn onClick={() => void navigator.clipboard.writeText(s.text).then(() => toast(t('requests.copied')), () => toast(t('requests.copyFailed')))}><Copy aria-hidden className="size-4" />{t('requests.copy')}</Btn>}</div>
      <p className="text-sm text-muted">{t('requests.otherSubject')}</p></section>
  );
}
