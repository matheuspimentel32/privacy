import { addDays, OPINION_MIN, today } from '@csd/shared';
import { api } from '../lib/api.js';
import { useDraft } from '../lib/hooks.js';
import { useI18n } from '../lib/i18n.js';
import { Facts } from '../ui/data.js';
import { ErrorNote, issueOf, Note, useAction } from '../ui/feedback.js';
import { Area, Btn, Field, Text } from '../ui/form.js';
import type { DpiaDetail } from './dpia-form.js';

type Event = DpiaDetail['history'][number];
const DPO = ['APPROVED', 'ADJUSTED'];
/** Decisões do último envio desta versão. */
const round = (d: DpiaDetail): Event[] => { const l = d.history.filter((h) => h.revision === d.revision); return l.slice(l.findLastIndex((h) => h.kind === 'SUBMITTED')); };

/** Linha do tempo do envio atual: cada etapa, quem decidiu, quando e o parecer. */
export function DpiaTimeline({ d }: { d: DpiaDetail }) {
  const { t, time, day } = useI18n(), l = round(d), find = (...k: string[]) => l.find((h) => k.includes(h.kind));
  if (!find('SUBMITTED')) return null;
  const risk = l.some((h) => h.kind.startsWith('RISK_')) || ['RISK_ANALYSIS', 'RISK_ACCEPTANCE', 'ACCEPTED'].includes(d.status);
  const steps = [['sent', 'PENDING_', find('SUBMITTED')], ['dpo', 'PENDING', find(...DPO, 'RETURNED')], ...(risk ? [['grc', 'RISK_ANALYSIS', find('RISK_FAVORABLE', 'RISK_UNFAVORABLE')], ['owner', 'RISK_ACCEPTANCE', find('RISK_ACCEPTED', 'RISK_REFUSED')]] : [])] as [name: 'sent' | 'dpo' | 'grc' | 'owner', waiting: string, event: Event | undefined][];
  return (
    <section className="card"><h2 className="mb-3">{t('timeline.title')}</h2><ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{steps.map(([name, waiting, h], i) => (
      <li key={name} className={`min-w-0 rounded-md border border-line border-t-4 p-3 ${h ? 'border-t-green' : d.status === waiting ? 'border-t-brand' : ''}`}><b className="block">{i + 1}. {t(`timeline.${name}`)}</b>
        {h ? <><span className="block">{t(`decision.${h.kind}`)}</span><span className="block text-sm text-muted">{time(h.at)}, {h.by ?? t('ui.unknown')}{h.bySubstitute && `, ${t('dpia.substitute')}`}</span>{h.opinion && <span className="mt-1 block whitespace-pre-wrap break-words">{h.opinion}</span>}{h.conditions && <span className="mt-1 block whitespace-pre-wrap break-words"><b>{t('risk.conditions')}:</b> {h.conditions}</span>}{h.reassessOn && <span className="mt-1 block">{t('risk.reassessOn')}: {day(h.reassessOn)}</span>}</>
          : <span className="block text-muted">{t(d.status === waiting ? 'timeline.waiting' : 'timeline.next')}</span>}</li>
    ))}</ol></section>
  );
}
/** O que a pessoa precisa ver antes de decidir. */
function RiskFacts({ d }: { d: DpiaDetail }) {
  const { t } = useI18n(), l = round(d), dpo = l.find((h) => DPO.includes(h.kind)), grc = l.find((h) => h.kind === 'RISK_FAVORABLE'), controls = d.options.controls.map((o) => o.name).join(', ');
  return <Facts items={[[t('field.dpia.processName'), d.processName], [t('field.dpia.activityName'), d.activityName], [t('field.dpia.inherentRisk'), d.inherent?.name], [t('field.dpia.residualRisk'), d.residual?.name], [t('field.dpia.controls'), controls || t('risk.noControls')], [t('risk.dpoOpinion'), dpo?.opinion], ...(grc ? ([[t('risk.grcOpinion'), grc.opinion], [t('risk.conditions'), grc.conditions]] as [string, string][]) : [])]} />;
}
/** Avisos e formulários das duas etapas de risco. */
export function DpiaRisk({ d, onDone }: { d: DpiaDetail; onDone(): void }) {
  const { t, day } = useI18n();
  return <>
    {d.acceptance.without && <Note tone="warn"><b>{t('status.dpia.NO_ACCEPTANCE')}.</b> {t('risk.withoutText')}</Note>}
    {d.status === 'ACCEPTANCE_EXPIRED' && <Note tone="error"><b>{t('status.dpia.ACCEPTANCE_EXPIRED')}.</b> {t('risk.expiredText', { day: day(d.reassessOn) })}</Note>}{d.status === 'ACCEPTED' && <Note>{t('risk.validUntil', { day: day(d.reassessOn) })}</Note>}
    {d.acceptance.missing && <Note tone="warn">{t('risk.noAcceptor')}</Note>}{d.can.sameStep && <Note>{t('error.SAME_PERSON')}</Note>}{d.can.otherDepartment && <Note>{t('error.RISK_OTHER_DEPARTMENT')}</Note>}
    {d.can.analyze && <Analysis key={d.version} d={d} onDone={onDone} />}{d.can.accept && <Acceptance key={d.version} d={d} onDone={onDone} />}
  </>;
}
const long = (s: string) => s.trim().length >= OPINION_MIN;
function Analysis({ d, onDone }: { d: DpiaDetail; onDone(): void }) {
  const { t } = useI18n(), { run, busy, error, issues } = useAction(), [s, set, draft] = useDraft(`risk.${d.id}.${d.version}`, () => ({ opinion: '', conditions: '' })), ready = long(s.opinion);
  const send = async (action: 'favorable' | 'unfavorable') => { if (await run(() => api.post(`/dpias/${d.id}/risk-analysis`, { action, ...s, version: d.version }), t(action === 'favorable' ? 'risk.sentToOwner' : 'dpia.returned'))) { draft.clean(); onDone(); } };
  return (
    <section className="card flex flex-col gap-4 border-l-4 border-l-green"><h2>{t('risk.analysis')}</h2>{draft.restored && <Note tone="ok" role="status">{t('draft.restored')}</Note>}<ErrorNote error={error} /><RiskFacts d={d} />
      <Field label={t('risk.grcOpinion')} required hint={t('risk.minHint')} error={issueOf(t, issues, 'opinion')}>{(p) => <Area {...p} value={s.opinion} max={600} onChange={(opinion) => set((x) => ({ ...x, opinion }))} />}</Field>
      <Field label={t('risk.conditions')} hint={t('risk.conditionsHint')} error={issueOf(t, issues, 'conditions')}>{(p) => <Area {...p} value={s.conditions} max={600} onChange={(conditions) => set((x) => ({ ...x, conditions }))} />}</Field>
      <Note>{t('risk.identity')}</Note>
      <div className="flex flex-wrap gap-2"><Btn kind="primary" disabled={busy || !ready} onClick={() => void send('favorable')}>{t('risk.favorable')}</Btn><Btn disabled={busy || !ready} onClick={() => void send('unfavorable')}>{t('risk.unfavorable')}</Btn></div></section>
  );
}
function Acceptance({ d, onDone }: { d: DpiaDetail; onDone(): void }) {
  const { t, day } = useI18n(), { run, busy, error, issues } = useAction(), [s, set, draft] = useDraft(`accept.${d.id}.${d.version}`, () => ({ opinion: '', reassessOn: '' })), ready = long(s.opinion), min = addDays(today(), 1), max = d.acceptance.limit!, inside = s.reassessOn >= min && s.reassessOn <= max;
  const send = async (action: 'accept' | 'refuse') => { if (await run(() => api.post(`/dpias/${d.id}/risk-acceptance`, { action, opinion: s.opinion, version: d.version, ...(action === 'accept' ? { reassessOn: s.reassessOn } : {}) }), t(action === 'accept' ? 'risk.accepted' : 'dpia.returned'))) { draft.clean(); onDone(); } };
  return (
    <section className="card flex flex-col gap-4 border-l-4 border-l-green"><h2>{t('risk.acceptance')}</h2>{draft.restored && <Note tone="ok" role="status">{t('draft.restored')}</Note>}<ErrorNote error={error} /><p>{t('risk.acceptanceText')}</p><RiskFacts d={d} />
      <Field label={t('field.dpia.justification')} required hint={t('risk.minHint')} error={issueOf(t, issues, 'opinion')}>{(p) => <Area {...p} value={s.opinion} max={600} onChange={(opinion) => set((x) => ({ ...x, opinion }))} />}</Field>
      <Field label={t('risk.reassessOn')} hint={t('risk.reassessHint', { day: day(max) })} error={issueOf(t, issues, 'reassessOn') ?? (s.reassessOn && !inside ? t('issue.REASSESS_RANGE') : undefined)}>{(p) => <Text {...p} type="date" value={s.reassessOn} onChange={(reassessOn) => set((x) => ({ ...x, reassessOn }))} />}</Field>
      <Note>{t('risk.identity')} {t('risk.permanent')}</Note>
      <div className="flex flex-wrap gap-2"><Btn kind="primary" disabled={busy || !ready || !inside} onClick={() => void send('accept')}>{t('risk.accept')}</Btn><Btn disabled={busy || !ready} onClick={() => void send('refuse')}>{t('risk.refuse')}</Btn></div></section>
  );
}
