import { Link, useParams } from 'react-router';
import { FIELDS, levelOf, OPINION_MIN, type Position, residualAllowed } from '@csd/shared';
import { api } from '../lib/api.js';
import { useDraft, useLoad } from '../lib/hooks.js';
import { useI18n } from '../lib/i18n.js';
import { DpiaChip, Facts, Loaded, Matrix, Page, Risk } from '../ui/data.js';
import { ErrorNote, issueOf, Note, useAction } from '../ui/feedback.js';
import { Area, Btn, btnClass, Field } from '../ui/form.js';
import type { DpiaDetail } from './dpia-form.js';
import { DpiaOrigin } from './dpia-link.js';
import { DpiaRisk, DpiaTimeline } from './dpia-risk.js';
import { DossierButton } from './dossier.js';
import { TransferFacts } from './transfer.js';
import { customText, type FormData, labelOf, shown, stepNames } from './shared-form.js';

export function DpiaDetailPage() {
  const { id } = useParams(), { t, day, time } = useI18n(), load = useLoad<DpiaDetail>(`/dpias/${id}`), form = useLoad<FormData>('/dpias/form'), cfg = form.data?.config;
  return (
    <Loaded load={load}>{(d) => {
      const yn = (v: boolean | null) => (v === null ? '' : t(v ? 'ui.yes' : 'ui.no')), open = ['DRAFT', 'PENDING', 'RETURNED', 'CANCELED'].includes(d.status), names = (k: string) => (d.options[k as keyof DpiaDetail['options']] ?? []).map((o) => o.name).join(', ');
      const value = (k: string) => (k === 'processName' || k === 'activityName' || k === 'justification' ? d[k] : k === 'startDate' ? (d.startDate ? day(d.startDate) : '') : k === 'role' ? (d.role ? t(`role.${d.role}`) : '') : k === 'internationalTransfer' || k === 'allDataNecessary' ? yn(d[k]) : k === 'inherentRisk' ? (d.inherent?.name ?? '') : k === 'residualRisk' ? (d.residual?.name ?? '') : names(k));
      return (
        <Page title={d.activityName} intro={d.processName} back={{ to: '/dpias', label: t('module.dpia') }} actions={<>{d.can.edit && <Link to={`/dpias/${d.id}/editar`} className={btnClass('primary')}>{t(d.status === 'DRAFT' ? 'dpia.fill' : d.status === 'RETURNED' ? 'dpia.fixTitle' : 'dpia.reassessTitle')}</Link>}{d.can.dossier && <DossierButton path={`/dpias/${d.id}/dossier`} />}</>}>
          <div className="card flex flex-col gap-3"><div className="flex flex-wrap items-center gap-3"><DpiaChip status={d.status} />{d.inherent && <span>{t('dpia.inherent')}: <Risk {...d.inherent} proposed={open} /></span>}{d.residual && <span>{t('dpia.residual')}: <Risk {...d.residual} proposed={open} /></span>}<span className="text-sm text-muted">{t('dpia.version', { n: d.revision })}</span></div>
            {!d.current && <Note tone="warn">{t('dpia.oldVersion')}</Note>}{d.allDataNecessary === false && <Note tone="warn">{t('dpia.notNecessary')}</Note>}{d.options.subjects.some((s) => s.marker === 'minors') && <Note tone="warn">{t('alert.minors')}</Note>}
            {d.revisions.length > 1 && <p className="flex flex-wrap gap-3 text-sm">{t('dpia.versions')} {d.revisions.map((r) => (r.id === d.id ? <b key={r.id}>{r.revision}</b> : <Link key={r.id} to={`/dpias/${r.id}`} className="min-w-6 text-center">{r.revision}</Link>))}</p>}</div>
          {d.status === 'DRAFT' && <Note>{t('dpia.draftNote')}</Note>}{d.status === 'CANCELED' && <Note tone="warn"><b>{t('dpia.canceled')}</b> {d.history.findLast((h) => h.kind === 'CANCELED')?.opinion ?? t('decision.REPLACED')}</Note>}<DpiaTimeline d={d} /><DpiaRisk d={d} onDone={load.reload} /><DpiaOrigin d={d} cfg={cfg} onDone={load.reload} />
          {d.can.selfSubmitted && <Note>{t('error.SELF_APPROVAL')}</Note>}{d.can.substituteOff && <Note>{t('error.SUBSTITUTE_NOT_ACTIVE')}</Note>}{d.can.decide ? <Decision key={d.version} d={d} onDone={load.reload} /> : d.inherent && <section className="card grid grid-cols-1 gap-5 xl:grid-cols-2"><div><h2 className="mb-2">{t('field.dpia.inherentRisk')}</h2><Matrix matrix={d.matrix} label={t('field.dpia.inherentRisk')} value={d.inherent} /></div><div><h2 className="mb-2">{t('field.dpia.residualRisk')}</h2><Matrix matrix={d.matrix} label={t('field.dpia.residualRisk')} value={d.residual} /></div></section>}
          {cfg && stepNames(t, 'dpia', cfg).map((name, i) => <section key={i} className="card"><h2 className="mb-3">{name}</h2><Facts items={[...FIELDS.dpia.filter((f) => f.step === i && shown(cfg, f.key)).map((f): [string, string] => [labelOf(t, cfg, 'dpia', f.key), value(f.key)]), ...cfg.custom.filter((c) => c.step === i && (c.active || customText(d.custom, c.id))).map((c): [string, string] => [c.name, customText(d.custom, c.id)])]} />{i === 3 && <TransferFacts rows={d.transfers} />}</section>)}
          <section className="card"><h2 className="mb-3">{t('ui.history')}</h2><ol className="flex flex-col gap-3">{[...d.history].reverse().map((h, i) => <li key={i} className="border-l-2 border-line pl-3"><b>{t(`decision.${h.kind}`)}</b>{h.level && <span> ({h.previous ? t('dpia.levelChange', { from: h.previous, to: h.level }) : h.level})</span>}<span className="block text-sm text-muted">{time(h.at)}, {h.by ?? t('ui.unknown')}{h.bySubstitute && `, ${t('dpia.substitute')}`}, {t('dpia.version', { n: h.revision })}</span>{h.opinion && <span className="block whitespace-pre-wrap break-words">{h.opinion}</span>}{h.conditions && <span className="block whitespace-pre-wrap break-words"><b>{t('risk.conditions')}:</b> {h.conditions}</span>}{h.reassessOn && <span className="block">{t('risk.reassessOn')}: {day(h.reassessOn)}</span>}</li>)}</ol></section>
        </Page>
      );
    }}</Loaded>
  );
}
function Decision({ d, onDone }: { d: DpiaDetail; onDone(): void }) {
  // Só há decisão em DPIA enviado, que sempre tem os dois riscos.
  const { t } = useI18n(), { run, busy, error, issues } = useAction(), residual = d.residual!, proposed: Position = { p: residual.p, i: residual.i }, controls = d.options.controls.length;
  const [s, set, draft] = useDraft(`decision.${d.id}.${d.version}`, () => ({ pos: proposed, opinion: '' })), adjusted = s.pos.p !== proposed.p || s.pos.i !== proposed.i, level = levelOf(d.matrix, s.pos), written = !!s.opinion.trim(), needs = level >= d.acceptance.level, short = needs && s.opinion.trim().length < OPINION_MIN;
  const send = async (action: 'approve' | 'return') => { const ok = await run(() => api.post(`/dpias/${d.id}/decision`, { action, opinion: s.opinion, version: d.version, ...(action === 'approve' ? { position: s.pos } : {}) }), t(action === 'return' ? 'dpia.returned' : needs ? 'risk.sentToGrc' : 'dpia.approved')); if (ok) { draft.clean(); onDone(); } };
  return (
    <section className="card flex flex-col gap-4 border-l-4 border-l-green"><h2>{t('dpia.decision')}</h2>{draft.restored && <Note tone="ok" role="status">{t('draft.restored')}</Note>}<ErrorNote error={error} />
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2"><div><h3 className="mb-2">{t('field.dpia.inherentRisk')}</h3><Matrix matrix={d.matrix} label={t('field.dpia.inherentRisk')} value={d.inherent} /></div><div><h3 className="mb-2">{t('field.dpia.residualRisk')}</h3><Matrix matrix={d.matrix} label={t('field.dpia.residualRisk')} value={s.pos} marks={[{ pos: proposed, text: t('dpia.proposed') }, ...(adjusted ? [{ pos: s.pos, text: t('dpia.adjusted') }] : [])]} allowed={(p) => residualAllowed(d.inherent, controls, p)} onPick={(pos) => set((x) => ({ ...x, pos }))} /></div></div>
      <p><b>{t('dpia.proposal')}</b> {residual.name}. {adjusted && <><b>{t('dpia.adjustedTo')}</b> {d.matrix.levels[level - 1]!.name}. </>}<b>{t('field.dpia.justification')}:</b> {d.justification}</p>
      {level >= 4 && <Note tone="warn">{t('dpia.highReauth')}</Note>}{needs && <Note>{t('risk.needs')}</Note>}
      <Field label={t('dpia.opinion')} required={adjusted || needs} hint={t(needs ? 'risk.minHint' : 'dpia.opinionHint')} error={issueOf(t, issues, 'opinion')}>{(p) => <Area {...p} value={s.opinion} max={600} onChange={(opinion) => set((x) => ({ ...x, opinion }))} />}</Field>
      <Note>{t('dpia.ras')}</Note>
      <div className="flex flex-wrap gap-2"><Btn kind="primary" disabled={busy || (adjusted && !written) || short} onClick={() => void send('approve')}>{t(adjusted ? 'dpia.approveAdjusted' : 'dpia.approve')}</Btn><Btn disabled={busy || !written} onClick={() => void send('return')}>{t('dpia.return')}</Btn></div>
    </section>
  );
}
