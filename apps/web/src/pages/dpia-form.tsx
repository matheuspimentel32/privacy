import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { DPIA_OPTION_FIELDS, DPIA_SINGLE_FIELDS, type DpiaInput, dpiaMissing, type DpiaOptionField, type DpiaStatus, listOfField, type Position, residualAllowed, type RiskMatrix, today } from '@csd/shared';
import { api } from '../lib/api.js';
import { useDraft, useLeaveGuard, useLoad } from '../lib/hooks.js';
import { useI18n } from '../lib/i18n.js';
import { Loaded, Matrix, NotFound, Page, Steps } from '../ui/data.js';
import { ErrorNote, issueOf, Note, useAction } from '../ui/feedback.js';
import { Area, Btn, Choice, type Chosen, Combo, Field, type Option, Text, toInput, YesNo } from '../ui/form.js';
import { CustomFields, customInput, type CustomRow, type CustomState, customState, type FormData, helpOf, labelOf, LeaveDialog, requiredOf, shown, stepNames } from './shared-form.js';

export interface Badge extends Position { level: number; name: string; color: string }
export interface DpiaDetail {
  id: number; version: number; revision: number; current: boolean; status: DpiaStatus; processName: string; activityName: string; startDate: string; role: 'CONTROLLER' | 'OPERATOR' | null; internationalTransfer: boolean | null; allDataNecessary: boolean | null; justification: string;
  inherent: Badge; residual: Badge; matrix: RiskMatrix; options: Record<DpiaOptionField, { id: number; name: string; marker: string | null }[]>; custom: CustomRow[];
  history: { revision: number; kind: 'SUBMITTED' | 'APPROVED' | 'ADJUSTED' | 'RETURNED'; opinion: string; bySubstitute: boolean; level: string | null; previous: string | null; at: string; by: string | null }[]; revisions: { id: number; revision: number; status: DpiaStatus }[]; can: { edit: boolean; decide: boolean; selfSubmitted: boolean; substituteOff: boolean };
}
type Form = FormData & { matrix: RiskMatrix };
interface State { processName: string; activityName: string; startDate: string; role: 'CONTROLLER' | 'OPERATOR' | null; internationalTransfer: boolean | null; allDataNecessary: boolean | null; inherent: Position | null; residual: Position | null; justification: string; options: Record<DpiaOptionField, Chosen[]>; custom: CustomState; version?: number }
const blank = (): State => ({ processName: '', activityName: '', startDate: '', role: null, internationalTransfer: null, allDataNecessary: null, inherent: null, residual: null, justification: '', options: Object.fromEntries(DPIA_OPTION_FIELDS.map((f) => [f, []])) as unknown as State['options'], custom: {} });
const pos = (b: Position): Position => ({ p: b.p, i: b.i });

/** Limpa o que deixou de valer: base incompatível e proposta de risco inválida. */
export function settle(s: State, bases: Option[]): State {
  const sensitive = s.options.sensitiveData.length > 0, legalBasis = s.options.legalBasis.filter((c) => { const b = 'id' in c ? bases.find((x) => x.id === c.id) : undefined; return !b || (sensitive ? b.appliesSensitive : b.appliesCommon); });
  const residual = s.residual && residualAllowed(s.inherent, s.options.controls.length, s.residual) ? s.residual : null;
  return { ...s, residual, options: { ...s.options, legalBasis } };
}
export function DpiaFormPage() {
  const { id } = useParams(), form = useLoad<Form>('/dpias/form'), cur = useLoad<DpiaDetail>(id ? `/dpias/${id}` : null);
  return <Loaded load={form}>{(f) => (id ? <Loaded load={cur}>{(d) => (d.can.edit ? <Editor form={f} current={d} /> : <NotFound />)}</Loaded> : <Editor form={f} current={null} />)}</Loaded>;
}
function Editor({ form, current: d }: { form: Form; current: DpiaDetail | null }) {
  const { t } = useI18n(), go = useNavigate(), cfg = form.config, bases = form.lists.legalBases ?? [], [step, setStep] = useState(0), [key] = useState(() => crypto.randomUUID()), { run, busy, error, issues } = useAction();
  const [s, set, draft] = useDraft<State>(`dpia.${d?.id ?? 'new'}`, () => (d ? { processName: d.processName, activityName: d.activityName, startDate: d.startDate, role: d.role, internationalTransfer: d.internationalTransfer, allDataNecessary: d.allDataNecessary, justification: d.justification, inherent: pos(d.inherent), residual: pos(d.residual), options: d.options, custom: customState(d.custom), version: d.version } : blank()));
  const blocker = useLeaveGuard(draft.dirty), put = (o: Partial<State>) => set((x) => settle({ ...x, ...o }, bases)), opt = (f: DpiaOptionField, v: Chosen[]) => set((x) => settle({ ...x, options: { ...x.options, [f]: v } }, bases));
  const input = (): DpiaInput => ({ processName: s.processName.trim(), activityName: s.activityName.trim(), startDate: s.startDate, role: s.role, internationalTransfer: s.internationalTransfer, allDataNecessary: s.allDataNecessary, inherent: s.inherent, residual: s.residual, justification: s.justification.trim(), options: Object.fromEntries(DPIA_OPTION_FIELDS.map((f) => [f, toInput(s.options[f])])) as DpiaInput['options'], custom: customInput(s.custom, cfg), ...(d ? { version: s.version } : {}) });
  const missing = dpiaMissing(input(), cfg, today()), here = missing.filter((m) => m.step === step), names = stepNames(t, 'dpia', cfg), label = (f: string) => (f.startsWith('custom:') ? (cfg.custom.find((c) => `custom:${c.id}` === f)?.name ?? '') : labelOf(t, cfg, 'dpia', f));
  const reachable = (n: number) => !missing.some((m) => m.step < n), wrong = [...issues, ...here.filter((m) => m.code === 'INVALID')], err = (f: string) => issueOf(t, wrong, f), sensitive = s.options.sensitiveData.length > 0;
  const field = (f: string) => ({ label: labelOf(t, cfg, 'dpia', f), help: helpOf(t, cfg, 'dpia', f), required: requiredOf(cfg, f), error: err(f) });
  const combo = (f: DpiaOptionField, without: Chosen[] = []) => {
    if (!shown(cfg, f)) return null;
    let options = form.lists[listOfField('dpia', f)!] ?? [];
    if (f === 'legalBasis') options = options.filter((o) => (sensitive ? o.appliesSensitive : o.appliesCommon));
    options = options.filter((o) => !without.some((w) => 'id' in w && w.id === o.id));
    // "Não há compartilhamento" exclui as demais opções.
    const change = (v: Chosen[]) => { const last = v.at(-1), none = (c: Chosen) => 'id' in c && c.marker === 'noSharing'; opt(f, f === 'sharing' && last && v.length > 1 ? (none(last) ? [last] : v.filter((c) => !none(c))) : v); };
    return <Field key={f} {...field(f)} {...(f === 'personalData' ? { required: requiredOf(cfg, f) && !sensitive } : {})}>{(p) => <Combo {...p} label={label(f)} single={DPIA_SINGLE_FIELDS.includes(f)} allowNew={!DPIA_SINGLE_FIELDS.includes(f)} value={s.options[f]} options={options} describe={(o) => (f === 'legalBasis' && sensitive && o.descriptionSensitive ? o.descriptionSensitive : (o.description ?? ''))} onChange={change} />}</Field>;
  };
  const yes = (f: 'internationalTransfer' | 'allDataNecessary') => shown(cfg, f) && <Field group {...field(f)}>{() => <YesNo value={s[f]} onChange={(v) => put({ [f]: v })} />}</Field>;
  const save = async () => {
    let to = 0; const ok = await run(async () => { to = (d ? await api.put<{ id: number }>(`/dpias/${d.id}`, input()) : await api.post<{ id: number }>('/dpias', input(), { 'Idempotency-Key': key })).id; draft.clean(); }, t('dpia.sent'));
    if (ok) setTimeout(() => void go(`/dpias/${to}`), 0);
  };
  return (
    <Page title={t(!d ? 'dpia.new' : d.status === 'RETURNED' ? 'dpia.fixTitle' : 'dpia.reassessTitle')} back={{ to: d ? `/dpias/${d.id}` : '/dpias', label: d ? d.activityName : t('module.dpia') }}>
      <LeaveDialog blocker={blocker} />{draft.restored && <Note tone="ok" role="status">{t('draft.restored')}</Note>}{d?.status === 'APPROVED' && <Note>{t('dpia.newVersion')}</Note>}
      {d?.status === 'RETURNED' && <Note tone="warn"><b>{t('dpia.returnReason')}</b> {d.history.findLast((h) => h.kind === 'RETURNED')?.opinion}</Note>}
      <Steps names={names} current={step} onGo={setStep} done={reachable} />
      <section className="card flex flex-col gap-5"><h2>{step + 1}. {names[step]}</h2>
        {step === 0 && <><Field {...field('processName')}>{(p) => <Text {...p} value={s.processName} max={80} className="uppercase" onChange={(processName) => put({ processName })} />}</Field><Field {...field('activityName')}>{(p) => <Text {...p} value={s.activityName} max={100} className="uppercase" onChange={(activityName) => put({ activityName })} />}</Field><Field {...field('startDate')} error={s.startDate > today() ? t('dpia.futureDate') : err('startDate')}>{(p) => <input {...p} required={undefined} aria-required type="date" max={today()} value={s.startDate} onChange={(e) => put({ startDate: e.target.value })} className="input max-w-56" />}</Field></>}
        {step === 1 && <>{combo('personalData')}{combo('sensitiveData')}{combo('subjects')}{combo('volume')}{s.options.subjects.some((x) => 'id' in x && x.marker === 'minors') && <Note tone="warn">{t('alert.minors')}</Note>}</>}
        {step === 2 && <>{shown(cfg, 'role') && <Field group {...field('role')}>{() => <Choice value={s.role} onChange={(role) => put({ role })} options={(['CONTROLLER', 'OPERATOR'] as const).map((r) => ({ value: r, label: t(`role.${r}`), help: t(`roleHelp.${r}`) }))} />}</Field>}{combo('purposes')}</>}
        {step === 3 && <>{combo('legalBasis')}<p className="text-sm text-muted">{t(sensitive ? 'dpia.basisSensitive' : 'dpia.basisCommon')}</p>{combo('sharing')}{combo('retention')}{yes('internationalTransfer')}{yes('allDataNecessary')}{s.allDataNecessary === false && <Note tone="warn">{t('dpia.notNecessary')}</Note>}</>}
        {step === 4 && <>{combo('risks')}{combo('impacts')}<Field group {...field('inherentRisk')}>{() => <Matrix matrix={form.matrix} label={label('inherentRisk')} value={s.inherent} onPick={(inherent) => put({ inherent })} />}</Field></>}
        {step === 5 && <>{combo('controls', s.options.plannedControls)}{combo('plannedControls', s.options.controls)}</>}
        {step === 6 && <><p>{t(s.options.controls.length ? 'dpia.residualHint' : 'dpia.residualFixed')}</p><Field group {...field('residualRisk')}>{() => <Matrix matrix={form.matrix} label={label('residualRisk')} value={s.residual} marks={[{ pos: s.inherent, text: t('dpia.inherent') }, { pos: s.residual, text: t('dpia.residual') }]} allowed={(p) => residualAllowed(s.inherent, s.options.controls.length, p)} onPick={(residual) => put({ residual })} />}</Field><Field {...field('justification')} hint={t('dpia.justificationHint')}>{(p) => <Area {...p} value={s.justification} max={600} onChange={(justification) => put({ justification })} />}</Field></>}
        <CustomFields form={form} step={step} value={s.custom} onChange={(custom) => put({ custom })} issues={issues} />
      </section>
      <ErrorNote error={error} />
      <div className="sticky bottom-0 -mx-3 flex flex-wrap items-center justify-between gap-2 border-t border-line bg-canvas px-3 py-3 sm:mx-0">
        <p role="status" className="basis-full text-sm">{here.length ? <><b>{t('ui.missing')}</b> {here.map((m) => label(m.field)).join(', ')}.</> : t('dpia.stepReady')}</p>
        <div className="flex gap-2"><Btn disabled={step === 0} onClick={() => setStep(step - 1)}>{t('ui.back')}</Btn>{step < 6 && <Btn kind="primary" disabled={!reachable(step + 1)} onClick={() => setStep(step + 1)}>{t('ui.advance')}</Btn>}{step === 6 && <Btn kind="primary" disabled={busy || missing.length > 0} onClick={() => void save()}>{t('dpia.send')}</Btn>}</div>
        <Btn onClick={() => void go(d ? `/dpias/${d.id}` : '/dpias')}>{t('ui.leave')}</Btn></div>
    </Page>
  );
}
