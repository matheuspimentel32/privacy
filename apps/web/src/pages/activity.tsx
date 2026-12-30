import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ACTIVITY_OPTION_FIELDS, type ActivityDisplayStatus, type ActivityInput, activityMissing, type ActivityOptionField, countryKey, type DpiaDisplayStatus, FIELDS, transferMissing } from '@csd/shared';
import { api } from '../lib/api.js';
import { useDraft, useLeaveGuard, useLoad } from '../lib/hooks.js';
import { useI18n } from '../lib/i18n.js';
import { useMe } from '../lib/session.js';
import { ActivityChip, DpiaChip, Facts, Loaded, Page, Steps } from '../ui/data.js';
import { Dialog, ErrorNote, issueOf, Note, useAction, useFeedback } from '../ui/feedback.js';
import { Area, Btn, Check, Choice, type Chosen, Combo, Field, Select, Text, toInput, YesNo } from '../ui/form.js';
import { ExportButtons } from './inventory.js';
import { countriesOf, type Transfer, TransferBlock, TransferFacts, type TransferGap, TransferPending, type TransferState } from './transfer.js';
import { DossierButton } from './dossier.js';
import { CustomFields, customInput, type CustomRow, type CustomState, customState, customText, type FormData, helpOf, labelOf, LeaveDialog, requiredOf, shown, stepNames } from './shared-form.js';

type Item = { id: number; name: string; marker: string | null; appliesSensitive: boolean };
interface Detail {
  id: number; version: number; name: string; description: string; departmentId: number; departmentName: string; processId: number; processName: string; noPersonalData: boolean; role: 'CONTROLLER' | 'OPERATOR' | null; essential: boolean | null; disposal: boolean | null; encryption: boolean | null;
  dpia: { id: number; status: DpiaDisplayStatus } | null; dpiaDraft: boolean; dpiaNeed: ActivityInput['dpiaNeed']; displayStatus: ActivityDisplayStatus; reviewedAt: string | null; validUntil: string | null; expiresInDays: number | null; expiring: boolean; editedAt: string; options: Record<ActivityOptionField, Item[]>; transfers: (Transfer & { itemId: number })[]; transferPending: TransferGap[]; custom: CustomRow[];
  history: { kind: string; note: string; at: string; by: string | null }[]; can: { edit: boolean; review: boolean; selfEdited: boolean; export: boolean; dossier: boolean };
}
type InventoryForm = FormData & { departments: { id: number; name: string; processes: { id: number; name: string }[] }[] };
type Options = Record<ActivityOptionField, Chosen[]>;

/** Alertas da seção 10.4: orientam, sem bloquear. */
function Alerts({ options: o }: { options: Options }) {
  const { t } = useI18n(), out: string[] = [];
  if (o.sensitiveData.length && o.legalBases.some((b) => 'id' in b && b.appliesSensitive === false)) out.push(t('alert.sensitiveBasis'));
  if (o.subjects.some((s) => 'id' in s && s.marker === 'minors')) out.push(t('alert.minors'));
  return out.map((x) => <Note key={x} tone="warn">{x}</Note>);
}
const HISTORY = { CREATED: 'history.created', UPDATED: 'history.updated', IMPORTED: 'history.imported', CONFIRMED: 'history.confirmed', RETURNED: 'history.returned' } as const;

export function ActivityPage() {
  const { id } = useParams(), { t, day, time } = useI18n(), load = useLoad<Detail>(`/inventory/activities/${id}`), form = useLoad<InventoryForm>('/inventory/form'), [note, setNote] = useState(''), { run, busy, error, issues } = useAction(), go = useNavigate();
  return (
    <Loaded load={load}>{(a) => {
      const review = (action: 'confirm' | 'return') => run(async () => { await api.post(`/inventory/activities/${a.id}/review`, { action, note, version: a.version }); setNote(''); load.reload(); }, t(action === 'confirm' ? 'review.confirmed' : 'review.returned'));
      const yn = (v: boolean | null) => (v === null ? '' : t(v ? 'ui.yes' : 'ui.no')), names = (f: ActivityOptionField) => a.options[f].map((i) => i.name).join(', ');
      const value = (k: string) => k === 'personalData' && a.noPersonalData ? t('inventory.noData') : k === 'role' ? (a.role ? t(`role.${a.role}`) : '') : k === 'essential' || k === 'disposal' || k === 'encryption' ? yn(a[k]) : k === 'dpiaNeed' ? t(`dpiaNeed.${a.dpiaNeed}`) : names(k as ActivityOptionField);
      const cfg = form.data?.config;
      return (
        <Page title={a.name} intro={`${a.departmentName}, ${a.processName}`} back={{ to: '/inventario', label: t('module.inventory') }} actions={<>{a.can.edit && <Btn kind="primary" onClick={() => void go(`/inventario/${a.id}/editar`)}>{t('ui.edit')}</Btn>}{a.can.export && <ExportButtons path={(f) => `/inventory/activities/${a.id}/export/${f}`} />}{a.can.dossier && <DossierButton path={`/inventory/activities/${a.id}/dossier`} />}</>}>
          <div className="card flex flex-col gap-3"><div className="flex flex-wrap items-center gap-3"><ActivityChip status={a.displayStatus} /><span className="text-sm text-muted">{t('inventory.lastReview')}: {day(a.reviewedAt)}</span>{a.validUntil && <span className="text-sm text-muted">{t('review.validUntil')}: {day(a.validUntil)}</span>}<span className="text-sm text-muted">{t('inventory.lastUpdate')}: {day(a.editedAt)}</span></div><p className="break-words">{a.description}</p>
            {a.expiring && a.expiresInDays !== null && <Note tone="warn">{t('review.expiring', { days: a.expiresInDays })}</Note>}<Alerts options={a.options} /><TransferPending gaps={a.transferPending} />{a.dpia && <p className="flex flex-wrap items-center gap-2"><b>{t('inventory.dpia')}</b><DpiaChip status={a.dpia.status} /><Link to={`/dpias/${a.dpia.id}`}>{t('inventory.openDpia')}</Link></p>}</div>
          {(a.can.review || a.can.selfEdited) && <section className="card flex flex-col gap-3 border-l-4 border-l-green"><h2>{t('review.title')}</h2><ErrorNote error={error} />
            {a.can.selfEdited ? <Note>{t('error.SELF_REVIEW')}</Note> : <><Field label={t('review.note')} hint={t('review.noteHint')} error={issueOf(t, issues, 'note')}>{(p) => <Area {...p} value={note} onChange={setNote} max={300} rows={2} />}</Field><div className="flex flex-wrap gap-2"><Btn kind="primary" disabled={busy} onClick={() => void review('confirm')}>{t('review.confirm')}</Btn><Btn disabled={busy || !note.trim()} onClick={() => void review('return')}>{t('review.return')}</Btn></div></>}</section>}
          {cfg && stepNames(t, 'inventory', cfg).map((name, i) => <section key={i} className="card"><h2 className="mb-3">{name}</h2><Facts items={[...FIELDS.inventory.filter((f) => f.step === i && !f.text && shown(cfg, f.key)).map((f): [string, string] => [labelOf(t, cfg, 'inventory', f.key), value(f.key)]), ...cfg.custom.filter((c) => c.step === i && (c.active || customText(a.custom, c.id))).map((c): [string, string] => [c.name, customText(a.custom, c.id)])]} />{i === 2 && <TransferFacts rows={a.transfers} cfg={cfg} />}</section>)}
          <section className="card"><h2 className="mb-3">{t('ui.history')}</h2><ol className="flex flex-col gap-3">{[...a.history].reverse().map((h, i) => { const k = h.kind === 'SUBMITTED' ? (h.note === 'CREATED' ? 'CREATED' : 'UPDATED') : h.kind; return <li key={i} className="border-l-2 border-line pl-3"><b>{t(HISTORY[k as keyof typeof HISTORY])}</b><span className="block text-sm text-muted">{time(h.at)}, {h.by ?? t('ui.unknown')}</span>{['CONFIRMED', 'RETURNED'].includes(h.kind) && h.note && <span className="block break-words">{h.note}</span>}</li>; })}</ol></section>
        </Page>
      );
    }}</Loaded>
  );
}

type Saved = { id: number; dpiaId: number | null };
interface State { departmentId: number | null; process: Chosen[]; name: string; description: string; noPersonalData: boolean; role: 'CONTROLLER' | 'OPERATOR' | null; essential: boolean | null; disposal: boolean | null; encryption: boolean | null; dpiaNeed: ActivityInput['dpiaNeed']; options: Options; transfers: TransferState; custom: CustomState; version?: number }
const noOptions = (): Options => Object.fromEntries(ACTIVITY_OPTION_FIELDS.map((f) => [f, []])) as unknown as Options;
export function ActivityFormPage() {
  const { id } = useParams(), form = useLoad<InventoryForm>('/inventory/form'), cur = useLoad<Detail>(id ? `/inventory/activities/${id}` : null);
  return <Loaded load={form}>{(f) => (id ? <Loaded load={cur}>{(a) => <Editor key={a.version} form={f} current={a} />}</Loaded> : <Editor form={f} current={null} />)}</Loaded>;
}
function Editor({ form, current: a }: { form: InventoryForm; current: Detail | null }) {
  const { t } = useI18n(), go = useNavigate(), me = useMe(), cfg = form.config, [step, setStep] = useState(0), [tried, setTried] = useState(false), [asking, setAsking] = useState(false), [reason, setReason] = useState(''), { toast } = useFeedback(), [key] = useState(() => crypto.randomUUID()), { run, busy, error, issues } = useAction();
  const only = form.departments.length === 1 ? form.departments[0]!.id : (me.departments.find((d) => form.departments.some((x) => x.id === d.id))?.id ?? null);
  const [s, set, draft] = useDraft<State>(`activity.${a?.id ?? 'new'}`, () => (a ? { ...a, process: [{ id: a.processId, name: a.processName }], custom: customState(a.custom), transfers: Object.fromEntries(a.transfers.map((x) => [countryKey({ id: x.itemId }), { mechanism: x.mechanism, contractRef: x.contractRef, explanation: x.explanation }])) } : { departmentId: only, process: [], name: '', description: '', noPersonalData: false, role: null, essential: null, disposal: null, encryption: null, dpiaNeed: 'TO_ASSESS', options: noOptions(), transfers: {}, custom: {} }));
  const blocker = useLeaveGuard(draft.dirty), put = (o: Partial<State>) => set((x) => ({ ...x, ...o })), opt = (f: ActivityOptionField, v: Chosen[]) => set((x) => ({ ...x, options: { ...x.options, [f]: v } }));
  const has = s.options.personalData.length + s.options.sensitiveData.length > 0, p0 = s.process[0], countries = s.noPersonalData && !has ? [] : countriesOf(s.options.locations, form.lists.locations ?? []);
  const input = (): ActivityInput => ({ departmentId: s.departmentId ?? 0, process: p0 ? ('id' in p0 ? { id: p0.id } : { name: p0.text }) : { name: '' }, name: s.name.trim(), description: s.description.trim(), noPersonalData: s.noPersonalData && !has, role: s.role, essential: s.essential, disposal: s.disposal, encryption: s.encryption, dpiaNeed: s.dpiaNeed, options: Object.fromEntries(ACTIVITY_OPTION_FIELDS.map((f) => [f, toInput(s.options[f])])) as ActivityInput['options'], transfers: countries.map((c) => { const r = s.transfers[c.key]; return { country: toInput([c.ref])[0]!, mechanism: r?.mechanism ?? null, contractRef: r?.contractRef.trim() ?? '', explanation: r?.mechanism === 'OTHER' ? r.explanation.trim() : '' }; }), custom: customInput(s.custom, cfg), ...(a ? { version: a.version } : {}) });
  const abroad = transferMissing(countries.map((c) => ({ key: c.key, recognized: !!c.item?.recognition })), new Map(input().transfers.map((x) => [countryKey(x.country), x]))), missing = [...activityMissing(input(), cfg), ...abroad], head = [...(s.departmentId ? [] : [{ step: -1, field: 'departmentId', code: 'REQUIRED' }]), ...(p0 ? [] : [{ step: -1, field: 'process', code: 'REQUIRED' }])], all = [...head, ...missing], problems = [...(tried ? all : abroad.filter((m) => ['NOT_RECOGNIZED', 'HOLDER_DATA'].includes(m.code))), ...issues], names = stepNames(t, 'inventory', cfg), err = (f: string) => issueOf(t, problems, f);
  const save = async (dpiaCancelReason?: string) => {
    setTried(true);
    if (all.length) { const first = all[0]!.step; if (first >= 0 && !all.some((m) => m.step === step)) setStep(first); return; }
    // "Não requer" com rascunho em aberto: o rascunho só é cancelado com justificativa.
    if (a?.dpiaDraft && s.dpiaNeed === 'NOT_REQUIRED' && !dpiaCancelReason) { setAsking(true); return; }
    setAsking(false);
    let to = 0; const ok = await run(async () => { const r = a ? await api.put<Saved>(`/inventory/activities/${a.id}`, { ...input(), ...(dpiaCancelReason ? { dpiaCancelReason } : {}) }) : await api.post<Saved>('/inventory/activities', input(), { 'Idempotency-Key': key }); to = r.id; draft.clean(); toast(t(r.dpiaId ? 'inventory.savedWithDpia' : 'inventory.saved')); });
    if (ok) setTimeout(() => void go(`/inventario/${to}`), 0);
  };
  const combo = (f: ActivityOptionField, list: string, o: { single?: boolean } = {}) => shown(cfg, f) && <Field key={f} label={labelOf(t, cfg, 'inventory', f)} help={helpOf(t, cfg, 'inventory', f)} required={requiredOf(cfg, f) && (f === 'personalData' ? !s.options.sensitiveData.length && !s.noPersonalData : has || !s.noPersonalData)} error={err(f)}>{(p) => <Combo {...p} {...o} label={labelOf(t, cfg, 'inventory', f)} allowNew value={s.options[f]} options={form.lists[list] ?? []} onChange={(v) => { opt(f, v); if ((f === 'personalData' || f === 'sensitiveData') && v.length) put({ noPersonalData: false }); }} />}</Field>;
  const yes = (f: 'essential' | 'disposal' | 'encryption') => shown(cfg, f) && <Field group label={labelOf(t, cfg, 'inventory', f)} help={helpOf(t, cfg, 'inventory', f)} required={requiredOf(cfg, f)} error={err(f)}>{() => <YesNo value={s[f]} onChange={(v) => put({ [f]: v })} />}</Field>;
  // `transfer:país:campo` vira "País: nome do campo".
  const transferName = (f: string) => { const [, key, k] = f.split(':'), c = countries.find((x) => x.key === key); return `${c?.name ?? ''}: ${labelOf(t, cfg, 'inventory', k === 'mechanism' ? 'transferMechanism' : k === 'contractRef' ? 'transferContract' : 'transferExplanation')}`; };
  const chosenData = [...s.options.personalData, ...s.options.sensitiveData], deps = a && !form.departments.some((d) => d.id === a.departmentId) ? [...form.departments, { id: a.departmentId, name: a.departmentName, processes: [] }] : form.departments;
  return (
    <Page title={a ? t('inventory.edit') : t('inventory.new')} back={{ to: a ? `/inventario/${a.id}` : '/inventario', label: a ? a.name : t('module.inventory') }}>
      <LeaveDialog blocker={blocker} />
      <Dialog title={t('inventory.cancelDpia')} open={asking} onClose={() => setAsking(false)}><p>{t('inventory.cancelDpiaText')}</p><Field label={t('inventory.cancelDpiaReason')} required>{(p) => <Area {...p} value={reason} onChange={setReason} max={300} rows={3} />}</Field>
        <div className="flex flex-wrap justify-end gap-2"><Btn onClick={() => setAsking(false)}>{t('ui.cancel')}</Btn><Btn kind="danger" disabled={busy || !reason.trim()} onClick={() => void save(reason.trim())}>{t('inventory.cancelDpiaAction')}</Btn></div></Dialog>
      {draft.restored && <Note tone="ok" role="status">{t('draft.restored')}</Note>}
      {!form.departments.length && <Note tone="warn">{t('inventory.noDepartment')}</Note>}
      <section className="card grid grid-cols-1 gap-4 md:grid-cols-2">
        <Field label={t('inventory.owner')} help={t('inventory.ownerHelp')} required error={err('departmentId')}>{(p) => <Select {...p} value={s.departmentId ? String(s.departmentId) : ''} empty={t('ui.select')} onChange={(v) => put({ departmentId: v ? Number(v) : null, ...(a ? {} : { process: [] }) })} options={deps.map((d) => ({ value: String(d.id), label: d.name }))} />}</Field>
        {a ? <Field label={t('inventory.process')} hint={a.departmentId !== s.departmentId ? t('inventory.moveWarn') : undefined}>{(p) => <Text {...p} value={a.processName} disabled onChange={() => undefined} />}</Field> : <Field label={t('inventory.process')} required error={err('process')}>{(p) => <Combo {...p} label={t('inventory.process')} single allowNew={!!s.departmentId} emptyText={t(s.departmentId ? 'inventory.noProcess' : 'inventory.chooseOwner')} value={s.process} options={deps.find((d) => d.id === s.departmentId)?.processes ?? []} onChange={(v) => put({ process: v })} />}</Field>}
        <Field label={labelOf(t, cfg, 'inventory', 'name')} help={helpOf(t, cfg, 'inventory', 'name')} required error={err('name')}>{(p) => <Text {...p} value={s.name} max={80} className="uppercase" onChange={(name) => put({ name })} />}</Field>
        <Field label={labelOf(t, cfg, 'inventory', 'description')} help={helpOf(t, cfg, 'inventory', 'description')} required error={err('description')}>{(p) => <Text {...p} value={s.description} max={160} onChange={(description) => put({ description })} />}</Field>
      </section>
      <Steps names={names} current={step} onGo={setStep} bad={tried ? [...new Set(missing.map((m) => m.step))] : []} />
      <section className="card flex flex-col gap-5"><h2>{step + 1}. {names[step]}</h2>
        {step === 0 && <>{combo('personalData', 'personalData')}{combo('sensitiveData', 'sensitiveData')}<Check checked={s.noPersonalData && !has} disabled={has} onChange={(v) => put({ noPersonalData: v })}>{t('inventory.noDataCheck')}</Check>{combo('subjects', 'subjects')}</>}
        {step === 1 && <>{shown(cfg, 'role') && <Field group label={labelOf(t, cfg, 'inventory', 'role')} help={helpOf(t, cfg, 'inventory', 'role')} required={requiredOf(cfg, 'role')} error={err('role')}>{() => <Choice value={s.role} onChange={(role) => put({ role })} options={(['CONTROLLER', 'OPERATOR'] as const).map((r) => ({ value: r, label: t(`role.${r}`), help: t(`roleHelp.${r}`) }))} />}</Field>}{combo('purposes', 'purposes')}{yes('essential')}
          {s.essential === false && <>{shown(cfg, 'nonEssentialData') && <Field label={labelOf(t, cfg, 'inventory', 'nonEssentialData')} help={helpOf(t, cfg, 'inventory', 'nonEssentialData')} error={err('nonEssentialData')}>{(p) => <Combo {...p} label={labelOf(t, cfg, 'inventory', 'nonEssentialData')} value={s.options.nonEssentialData} options={chosenData.flatMap((c) => ('id' in c ? [{ id: c.id, name: c.name }] : []))} onChange={(v) => opt('nonEssentialData', v)} />}</Field>}{combo('nonEssentialReasons', 'nonEssentialReasons')}</>}{combo('legalBases', 'legalBases')}</>}
        {step === 2 && <>{combo('sources', 'sources')}{combo('systems', 'systems')}{combo('locations', 'locations')}<TransferBlock cfg={cfg} countries={countries} value={s.transfers} onChange={(transfers) => put({ transfers })} issues={problems} /></>}{step === 3 && <>{combo('sharing', 'sharing')}{combo('accessMeans', 'accessMeans')}</>}
        {step === 4 && <>{combo('retention', 'retentionInventory', { single: true })}{yes('disposal')}{combo('controls', 'controls')}{yes('encryption')}{shown(cfg, 'dpiaNeed') && <Field group label={labelOf(t, cfg, 'inventory', 'dpiaNeed')} help={helpOf(t, cfg, 'inventory', 'dpiaNeed')}>{() => <Choice value={s.dpiaNeed} onChange={(dpiaNeed) => put({ dpiaNeed })} options={(['TO_ASSESS', 'REQUIRED', 'NOT_REQUIRED'] as const).map((v) => ({ value: v, label: t(`dpiaNeed.${v}`) }))} />}</Field>}</>}
        <CustomFields form={form} step={step} value={s.custom} onChange={(custom) => put({ custom })} issues={problems} /><Alerts options={s.options} />
      </section>
      <ErrorNote error={error} />{tried && all.length > 0 && <Note tone="error" role="alert">{t('ui.missing')} {all.map((m) => (m.field === 'departmentId' ? t('inventory.owner') : m.field === 'process' ? t('inventory.process') : m.field.startsWith('custom:') ? (cfg.custom.find((c) => `custom:${c.id}` === m.field)?.name ?? '') : m.field.startsWith('transfer:') ? transferName(m.field) : labelOf(t, cfg, 'inventory', m.field))).join(', ')}.</Note>}
      <div className="sticky bottom-0 -mx-3 flex flex-wrap items-center justify-between gap-2 border-t border-line bg-canvas px-3 py-3 sm:mx-0"><div className="flex gap-2"><Btn disabled={step === 0} onClick={() => setStep(step - 1)}>{t('ui.back')}</Btn><Btn disabled={step === 4} onClick={() => setStep(step + 1)}>{t('ui.advance')}</Btn></div><div className="flex gap-2"><Btn onClick={() => void go(a ? `/inventario/${a.id}` : '/inventario')}>{t('ui.leave')}</Btn><Btn kind="primary" disabled={busy} onClick={() => void save()}>{t('inventory.save')}</Btn></div></div>
    </Page>
  );
}
