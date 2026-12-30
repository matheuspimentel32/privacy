import { useState } from 'react';
import { Link } from 'react-router';
import type { DpiaStatus, FormConfig } from '@csd/shared';
import { api } from '../lib/api.js';
import { useLoad } from '../lib/hooks.js';
import { useI18n } from '../lib/i18n.js';
import { Loaded } from '../ui/data.js';
import { Dialog, ErrorNote, issueOf, Note, useAction, useFeedback } from '../ui/feedback.js';
import { Btn, Check, type Chosen, Combo, Field, type Option } from '../ui/form.js';
import type { DpiaDetail } from './dpia-form.js';
import { labelOf } from './shared-form.js';

interface Candidate { id: number; name: string; processName: string; departmentName: string; need: 'TO_ASSESS' | 'REQUIRED' | 'NOT_REQUIRED'; dpia: DpiaStatus | null }
/** Lista com digitação das atividades ao alcance da pessoa. */
export function ActivityPick({ usable, hint, onPick, error }: { usable(a: Candidate): boolean; hint: string; onPick(a: Candidate | null): void; error?: string | undefined }) {
  const { t } = useI18n(), load = useLoad<Candidate[]>('/dpias/activities'), [value, setValue] = useState<Chosen[]>([]);
  return (
    <Loaded load={load}>{(all) => {
      const list = all.filter(usable), options = list.map((a) => ({ id: a.id, name: a.name, description: `${a.departmentName}, ${a.processName}` }) as Option);
      return list.length ? <Field label={t('dpia.activity')} hint={hint} required error={error}>{(p) => <Combo {...p} label={t('dpia.activity')} single value={value} options={options} describe={(o) => o.description ?? ''} onChange={(v) => { const c = v.at(-1); setValue(v); onPick(c && 'id' in c ? (list.find((a) => a.id === c.id) ?? null) : null); }} />}</Field> : <Note>{t('dpia.noActivity')}</Note>;
    }}</Loaded>
  );
}
/** Atividade ligada, o que mudou nela e as ações possíveis em cada situação. */
export function DpiaOrigin({ d, cfg, onDone }: { d: DpiaDetail; cfg: FormConfig | undefined; onDone(): void }) {
  const { t } = useI18n(), { run, busy, error } = useAction(), { confirm } = useFeedback(), [linking, setLinking] = useState(false), a = d.activity;
  const names = cfg ? d.changed.map((f) => labelOf(t, cfg, 'dpia', f)).join(', ') : '';
  const refresh = async () => { if (await confirm({ title: t('dpia.refresh'), text: t('dpia.refreshText', { fields: names }), action: t('dpia.refresh') })) await run(async () => { await api.post(`/dpias/${d.id}/refresh`, { version: d.version }); onDone(); }, t('dpia.refreshed')); };
  return (
    <section className="card flex flex-col gap-3"><h2>{t('dpia.origin')}</h2><ErrorNote error={error} />
      {a ? <p className="break-words">{a.open ? <Link to={`/inventario/${a.id}`} className="font-bold">{a.name}</Link> : <b>{a.name}</b>}<span className="block text-sm text-muted">{a.departmentName}, {a.processName}</span></p>
        : <><Note tone="warn"><b>{t('dpia.unlinked')}.</b> {t('dpia.unlinkedText')}</Note>{d.can.link && <div><Btn onClick={() => setLinking(true)}>{t('dpia.link')}</Btn></div>}</>}
      {a?.need === 'NOT_REQUIRED' && !['DRAFT', 'CANCELED'].includes(d.status) && <Note tone="warn">{t('dpia.divergence')}</Note>}
      {d.changed.length > 0 && cfg && <Note tone="warn"><b>{t('dpia.changed')}</b> {names}.{['APPROVED', 'ACCEPTED', 'ACCEPTANCE_EXPIRED'].includes(d.status) && <> {t('dpia.suggestReassess')}</>}</Note>}
      {d.changed.length > 0 && d.can.refresh && <div><Btn disabled={busy} onClick={() => void refresh()}>{t('dpia.refresh')}</Btn></div>}
      <Dialog title={t('dpia.link')} open={linking} onClose={() => setLinking(false)}><LinkForm d={d} onDone={() => { setLinking(false); onDone(); }} /></Dialog>
    </section>
  );
}
function LinkForm({ d, onDone }: { d: DpiaDetail; onDone(): void }) {
  const { t } = useI18n(), { run, busy, error, issues } = useAction(), [chosen, setChosen] = useState<Candidate | null>(null), [replace, setReplace] = useState(false), draft = chosen?.dpia === 'DRAFT';
  const send = async () => { if (await run(() => api.post(`/dpias/${d.id}/link`, { activityId: chosen!.id, replaceDraft: draft && replace, version: d.version }), t('dpia.linked'))) onDone(); };
  return <><p>{t('dpia.linkText')}</p><ActivityPick usable={(a) => a.dpia === null || a.dpia === 'DRAFT'} hint={t('dpia.linkHint')} onPick={(a) => { setChosen(a); setReplace(false); }} error={issueOf(t, issues, 'activityId')} />
    {draft && <Check checked={replace} onChange={setReplace}>{t('dpia.replaceDraft')}</Check>}<ErrorNote error={error} />
    <div className="flex justify-end"><Btn kind="primary" disabled={busy || !chosen || (draft && !replace)} onClick={() => void send()}>{t('dpia.link')}</Btn></div></>;
}
