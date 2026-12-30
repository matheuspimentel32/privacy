import { type FormEvent, useState } from 'react';
import { useSearchParams } from 'react-router';
import { addDays, daysBetween, FIELD_MODULES, type FieldModule, isDay, type MessageKey, type Parameters, reviewValidUntil, type RiskMatrix, STEP_COUNT, textOn, today } from '@csd/shared';
import { api } from '../../lib/api.js';
import { useDraft, useLoad } from '../../lib/hooks.js';
import { useI18n } from '../../lib/i18n.js';
import { Chip, Loaded, Page, Table, Tabs } from '../../ui/data.js';
import { Dialog, ErrorNote, issueOf, Note, useAction } from '../../ui/feedback.js';
import { Area, Btn, Check, Field, NumberInput, Select, Text } from '../../ui/form.js';
import { back, ParamForm, ReauthBar, useCanEdit } from './common.js';

interface FieldRow { key: string; step: number; locked: boolean; label: string; help: string; visible: boolean; required: boolean; version: number }
interface CustomRow { id: number; step: number; name: string; type: 'TEXT' | 'SINGLE' | 'MULTI'; required: boolean; active: boolean; version: number }
interface Fields { fields: FieldRow[]; custom: CustomRow[]; steps: { names: string[] | null; version: number } }
const TABS = ['fields', 'matrix', 'requests', 'deadlines', 'officer'] as const;

export function SettingsPage() {
  const { t } = useI18n(), [sp, setSp] = useSearchParams(), tab = TABS.find((x) => x === sp.get('aba')) ?? 'fields';
  return (
    <Page title={t('admin.settings')} back={back(t('module.admin'))}><Tabs value={tab} onChange={(v) => setSp({ aba: v })} tabs={TABS.map((v) => ({ value: v, label: t(`settings.${v}`) }))} />
      {tab !== 'fields' && <ReauthBar />}{tab === 'fields' && <FieldsTab />}{tab === 'matrix' && <><RiskParams /><MatrixTab /></>}
      {tab === 'requests' && <ParamForm name="requests" title={t('settings.requests')}>{(v, put, issues, disabled) => <>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2"><Field label={t('settings.dueDays')} hint={t('settings.dueDaysHint')} error={issueOf(t, issues, 'dueDays')}>{(p) => <NumberInput {...p} disabled={disabled} min={1} limit={365} value={v.dueDays} onChange={(dueDays) => put({ dueDays })} />}</Field><Field label={t('settings.alertDays')} error={issueOf(t, issues, 'alertDays')}>{(p) => <NumberInput {...p} disabled={disabled} min={0} limit={60} value={v.alertDays} onChange={(alertDays) => put({ alertDays })} />}</Field>
          {v.dueDays > 15 && <div className="md:col-span-2"><Note tone="warn">{t('settings.dueDaysWarn')}</Note></div>}
          <Field label={t('settings.holderRetention')} hint={t('settings.holderRetentionHint')} error={issueOf(t, issues, 'holderRetentionYears')}>{(p) => <NumberInput {...p} disabled={disabled} min={1} limit={30} value={v.holderRetentionYears} onChange={(holderRetentionYears) => put({ holderRetentionYears })} />}</Field></div>
        <Check checked={v.requireIdentity} disabled={disabled} onChange={(requireIdentity) => put({ requireIdentity })}>{t('settings.requireIdentity')}</Check><Field label={t('settings.template')} hint={t('settings.templateHint')}>{(p) => <Area {...p} disabled={disabled} value={v.replyTemplate} max={4000} rows={14} onChange={(replyTemplate) => put({ replyTemplate })} />}</Field></>}</ParamForm>}
      {tab === 'deadlines' && <ParamForm name="deadlines" title={t('settings.deadlines')}>{(v, put, issues, disabled) => <><div className="grid grid-cols-1 gap-4 md:grid-cols-2">{([['reviewValidityDays', 1, 3650], ['reviewWarningDays', 0, 365], ['dpiaValidityDays', 1, 3650]] as const).map(([k, min, limit]) => <Field key={k} label={t(`settings.${k}`)} error={issueOf(t, issues, k)}>{(p) => <NumberInput {...p} disabled={disabled} min={min} limit={limit} value={v[k]} onChange={(n) => put({ [k]: n })} />}</Field>)}
        <Field label={t('settings.reviewCycleStart')} hint={t('settings.reviewCycleStartHint')} error={issueOf(t, issues, 'reviewCycleStart')}>{(p) => <Text {...p} disabled={disabled} type="date" value={v.reviewCycleStart} onChange={(reviewCycleStart) => put({ reviewCycleStart })} />}</Field></div><CycleNote v={v} /></>}</ParamForm>}
      {tab === 'officer' && <OfficerTab />}</Page>
  );
}
/** Traduz os números em datas, antes de salvar. */
function CycleNote({ v }: { v: Parameters['deadlines'] }) {
  const { t, day } = useI18n(), now = today();
  if (!(v.reviewValidityDays >= 1) || (v.reviewCycleStart && !isDay(v.reviewCycleStart))) return null;
  if (!v.reviewCycleStart) return <Note>{t('settings.cycleRolling', { day: day(reviewValidUntil(now, v)) })}</Note>;
  const next = addDays(reviewValidUntil(now, v), 1);
  return <Note>{t('settings.cycleFixed', { day: day(next), n: daysBetween(now, next) })}</Note>;
}
function OfficerTab() {
  const { t } = useI18n(), users = useLoad<{ items: { id: number; name: string | null; active: boolean }[] }>('/admin/users?size=100');
  return (
    <ParamForm name="officer" title={t('settings.officer')}>{(v, put, issues, disabled) => <>{users.error && <ErrorNote error={users.error} />}<p className="text-muted">{t('settings.officerText')}</p>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2"><Field label={t('settings.officerName')}>{(p) => <Text {...p} disabled={disabled} value={v.name} max={100} onChange={(name) => put({ name })} />}</Field><Field label={t('settings.officerEmail')} error={issueOf(t, issues, 'email')}>{(p) => <Text {...p} disabled={disabled} type="email" value={v.email} max={120} onChange={(email) => put({ email })} />}</Field></div>
      <h3>{t('settings.substitute')}</h3><p className="text-muted">{t('settings.substituteText')}</p>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2"><Field label={t('settings.substituteUser')} hint={t('settings.substituteUserHint')} error={issueOf(t, issues, 'substituteUserId')}>{(p) => <Select {...p} disabled={disabled} value={v.substituteUserId ? String(v.substituteUserId) : ''} empty={t('settings.noSubstitute')} onChange={(id) => put({ substituteUserId: id ? Number(id) : null })} options={(users.data?.items ?? []).filter((u) => u.active || u.id === v.substituteUserId).map((u) => ({ value: String(u.id), label: u.name ?? `#${u.id}` }))} />}</Field><Field label={t('settings.substituteName')}>{(p) => <Text {...p} disabled={disabled} value={v.substituteName} max={100} onChange={(substituteName) => put({ substituteName })} />}</Field>
        <Field label={t('settings.substituteEmail')} error={issueOf(t, issues, 'substituteEmail')}>{(p) => <Text {...p} disabled={disabled} type="email" value={v.substituteEmail} max={120} onChange={(substituteEmail) => put({ substituteEmail })} />}</Field><div className="hidden md:block" />
        <Field label={t('settings.absenceStart')}>{(p) => <Text {...p} disabled={disabled} type="date" value={v.absenceStart} onChange={(absenceStart) => put({ absenceStart })} />}</Field><Field label={t('settings.absenceEnd')} hint={t('settings.absenceEndHint')} error={issueOf(t, issues, 'absenceEnd')}>{(p) => <Text {...p} disabled={disabled} type="date" value={v.absenceEnd} onChange={(absenceEnd) => put({ absenceEnd })} />}</Field></div></>}</ParamForm>
  );
}
function FieldsTab() {
  const { t } = useI18n(), edit = useCanEdit(), [m, setM] = useState<FieldModule>('inventory'), load = useLoad<Fields>(`/admin/fields/${m}`), [form, setForm] = useState<{ field: FieldRow } | { custom: CustomRow | null } | { steps: true } | null>(null), done = () => { setForm(null); load.reload(); };
  return (
    <><Field label={t('settings.module')}>{(p) => <Select {...p} value={m} onChange={(v) => v && setM(v)} options={FIELD_MODULES.map((x) => ({ value: x, label: t(`module.${x}`) }))} className="sm:max-w-xs" />}</Field>
      <Loaded load={load}>{(d) => { const name = (i: number) => (i < 0 ? t('settings.header') : (d.steps.names?.[i] ?? t(`step.${m}.${i}` as MessageKey))), std = (k: string) => t(`field.${m}.${k}` as MessageKey); return <>
        {edit && <div className="flex flex-wrap gap-2"><Btn kind="primary" onClick={() => setForm({ custom: null })}>{t('settings.addField')}</Btn>{m !== 'requests' && <Btn onClick={() => setForm({ steps: true })}>{t('settings.renameSteps')}</Btn>}</div>}
        <Table label={t('settings.fields')}><thead><tr><th className="min-w-48">{t('settings.field')}</th><th>{t('settings.step')}</th><th>{t('settings.visible')}</th><th>{t('settings.required')}</th>{edit && <th>{t('ui.action')}</th>}</tr></thead><tbody>
          {d.fields.map((f) => <tr key={f.key}><td><b>{f.label || std(f.key)}</b>{f.locked && <span className="block text-sm text-muted">{t('settings.locked')}</span>}</td><td>{name(f.step)}</td><td>{t(f.visible ? 'ui.yes' : 'ui.no')}</td><td>{t(f.required ? 'ui.yes' : 'ui.no')}</td>{edit && <td><Btn kind="link" onClick={() => setForm({ field: f })}>{t('ui.edit')}</Btn></td>}</tr>)}
          {d.custom.map((c) => <tr key={c.id}><td><b>{c.name}</b><span className="block text-sm text-muted">{t('settings.custom')}, {t(`settings.type.${c.type}`)}</span></td><td>{name(c.step)}</td><td>{c.active ? t('ui.yes') : <Chip>{t('ui.inactive')}</Chip>}</td><td>{t(c.required ? 'ui.yes' : 'ui.no')}</td>{edit && <td><Btn kind="link" onClick={() => setForm({ custom: c })}>{t('ui.edit')}</Btn></td>}</tr>)}</tbody></Table>
        <Dialog title={!form ? '' : 'field' in form ? form.field.label || std(form.field.key) : 'steps' in form ? t('settings.renameSteps') : (form.custom?.name ?? t('settings.addField'))} open={!!form} onClose={() => setForm(null)}>
          {form && 'field' in form && <FieldForm m={m} f={form.field} standard={std(form.field.key)} onDone={done} />}{form && 'custom' in form && <CustomForm m={m} c={form.custom} steps={Array.from({ length: STEP_COUNT[m] }, (_, i) => name(i))} onDone={done} />}{form && 'steps' in form && m !== 'requests' && <StepsForm m={m} names={Array.from({ length: STEP_COUNT[m] }, (_, i) => name(i))} version={d.steps.version} onDone={done} />}</Dialog></>; }}</Loaded></>
  );
}
function FieldForm({ m, f, standard, onDone }: { m: FieldModule; f: FieldRow; standard: string; onDone(): void }) {
  const { t } = useI18n(), { run, busy, error } = useAction(), [d, set] = useState({ label: f.label, help: f.help, visible: f.visible, required: f.required });
  const save = async (e: FormEvent) => { e.preventDefault(); if (await run(() => api.put(`/admin/fields/${m}/${f.key}`, { ...d, required: d.visible && d.required, version: f.version }), t('admin.saved'))) onDone(); };
  return <form onSubmit={(e) => void save(e)} className="flex flex-col gap-4"><ErrorNote error={error} /><Field label={t('settings.label')} hint={t('settings.labelHint', { name: standard })}>{(p) => <Text {...p} value={d.label} max={80} onChange={(label) => set({ ...d, label })} />}</Field><Field label={t('settings.help')} hint={t('settings.helpHint')}>{(p) => <Area {...p} value={d.help} max={600} onChange={(help) => set({ ...d, help })} />}</Field>{f.locked ? <Note>{t('settings.lockedText')}</Note> : <div><Check checked={d.visible} onChange={(visible) => set({ ...d, visible })}>{t('settings.visible')}</Check><Check checked={d.visible && d.required} disabled={!d.visible} onChange={(required) => set({ ...d, required })}>{t('settings.required')}</Check></div>}<div className="flex justify-end"><Btn type="submit" kind="primary" disabled={busy}>{t('ui.save')}</Btn></div></form>;
}
function CustomForm({ m, c, steps, onDone }: { m: FieldModule; c: CustomRow | null; steps: string[]; onDone(): void }) {
  const { t } = useI18n(), { run, busy, error, issues } = useAction(), [d, set] = useState({ name: c?.name ?? '', step: String(c?.step ?? 0), type: c?.type ?? ('TEXT' as CustomRow['type']), required: c?.required ?? false, active: c?.active ?? true, options: '' });
  const save = async (e: FormEvent) => { e.preventDefault(); const body = { name: d.name, required: d.required }; if (await run(() => (c ? api.put(`/admin/custom-fields/${c.id}`, { ...body, active: d.active, version: c.version }) : api.post('/admin/custom-fields', { ...body, module: m, step: Number(d.step), type: d.type, options: d.type === 'TEXT' ? [] : d.options.split('\n').map((x) => x.trim()).filter(Boolean) })), t('admin.saved'))) onDone(); };
  return (
    <form onSubmit={(e) => void save(e)} className="flex flex-col gap-4"><ErrorNote error={error} /><Field label={t('records.name')} required error={issueOf(t, issues, 'name')}>{(p) => <Text {...p} value={d.name} max={80} onChange={(name) => set({ ...d, name })} />}</Field>
      {!c && <><Field label={t('settings.step')}>{(p) => <Select {...p} value={d.step} onChange={(step) => set({ ...d, step })} options={steps.map((n, i) => ({ value: String(i), label: n }))} />}</Field><Field label={t('settings.type')}>{(p) => <Select {...p} value={d.type} onChange={(v) => v && set({ ...d, type: v })} options={(['TEXT', 'SINGLE', 'MULTI'] as const).map((v) => ({ value: v, label: t(`settings.type.${v}`) }))} />}</Field>{d.type !== 'TEXT' && <Field label={t('settings.options')} hint={t('settings.optionsHint')} required error={issueOf(t, issues, 'options')}>{(p) => <Area {...p} value={d.options} max={6000} onChange={(options) => set({ ...d, options })} />}</Field>}</>}
      <Check checked={d.required} onChange={(required) => set({ ...d, required })}>{t('settings.required')}</Check>{c && <><Check checked={d.active} onChange={(active) => set({ ...d, active })}>{t('ui.active')}</Check><p className="text-sm text-muted">{t('settings.customKeep')}</p></>}<div className="flex justify-end"><Btn type="submit" kind="primary" disabled={busy || !d.name.trim()}>{t('ui.save')}</Btn></div></form>
  );
}
function StepsForm({ m, names, version, onDone }: { m: 'inventory' | 'dpia'; names: string[]; version: number; onDone(): void }) {
  const { t } = useI18n(), { run, busy, error } = useAction(), [l, set] = useState(names);
  return <form onSubmit={(e) => { e.preventDefault(); void run(() => api.put(`/admin/steps/${m}`, { names: l, version }), t('admin.saved')).then((ok) => { if (ok) onDone(); }); }} className="flex flex-col gap-3"><ErrorNote error={error} />{l.map((n, i) => <Field key={i} label={t('settings.stepN', { n: i + 1 })}>{(p) => <Text {...p} value={n} max={40} onChange={(v) => set(l.map((x, j) => (j === i ? v : x)))} />}</Field>)}<div className="flex justify-end"><Btn type="submit" kind="primary" disabled={busy || l.some((n) => !n.trim())}>{t('ui.save')}</Btn></div></form>;
}
/** Quando o aceite é exigido e o prazo máximo da reavaliação. Os nomes dos níveis vêm da matriz em vigor. */
function RiskParams() {
  const { t } = useI18n(), load = useLoad<{ matrix: RiskMatrix }>('/admin/matrix');
  return <Loaded load={load}>{({ matrix }) => <ParamForm name="risk" title={t('settings.risk')}>{(v, put, issues, disabled) => <><p>{t('settings.riskText')}</p><div className="grid grid-cols-1 gap-4 md:grid-cols-3">
    <Field label={t('settings.acceptanceLevel')} error={issueOf(t, issues, 'acceptanceLevel')}>{(p) => <Select {...p} disabled={disabled} value={String(v.acceptanceLevel)} onChange={(n) => put({ acceptanceLevel: Number(n) })} options={matrix.levels.map((l, i) => ({ value: String(i + 1), label: l.name }))} />}</Field>
    <Field label={t('settings.maxMonths', { level: matrix.levels[3]!.name })} error={issueOf(t, issues, 'maxMonths')}>{(p) => <NumberInput {...p} disabled={disabled} min={1} limit={60} value={v.maxMonths} onChange={(maxMonths) => put({ maxMonths })} />}</Field>
    <Field label={t('settings.maxMonthsCritical', { level: matrix.levels[4]!.name })} hint={t('settings.maxMonthsHint')} error={issueOf(t, issues, 'maxMonthsCritical')}>{(p) => <NumberInput {...p} disabled={disabled} min={1} limit={60} value={v.maxMonthsCritical} onChange={(maxMonthsCritical) => put({ maxMonthsCritical })} />}</Field></div></>}</ParamForm>}</Loaded>;
}
function MatrixTab() { const load = useLoad<{ version: number; matrix: RiskMatrix; versions: number }>('/admin/matrix'); return <Loaded load={load}>{(d) => <MatrixEditor key={d.version} data={d} onSaved={load.reload} />}</Loaded>; }
function MatrixEditor({ data, onSaved }: { data: { version: number; matrix: RiskMatrix }; onSaved(): void }) {
  const { t } = useI18n(), edit = useCanEdit(), { run, busy, error } = useAction(), [m, set, draft] = useDraft(`matrix.${data.version}`, () => data.matrix), five = [0, 1, 2, 3, 4], swap = <X,>(l: X[], i: number, v: X) => l.map((x, j) => (j === i ? v : x));
  const save = async () => { if (await run(async () => { await api.put('/admin/matrix', { matrix: m, version: data.version }); draft.clean(); }, t('settings.matrixSaved'))) onSaved(); };
  const scale = (k: 'probabilities' | 'impacts') => <section className="card flex flex-col gap-3"><h2>{t(`settings.${k}`)}</h2>{five.map((i) => <div key={i} className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_2fr]"><Text aria-label={t('settings.nameOf', { n: i + 1 })} disabled={!edit} value={m[k][i]!.name} max={40} onChange={(name) => set({ ...m, [k]: swap(m[k], i, { ...m[k][i]!, name }) })} /><Text aria-label={t('settings.descriptionOf', { n: i + 1 })} disabled={!edit} value={m[k][i]!.description} max={160} onChange={(description) => set({ ...m, [k]: swap(m[k], i, { ...m[k][i]!, description }) })} /></div>)}</section>;
  return (
    <div className="flex flex-col gap-4"><Note>{t('settings.matrixText')}</Note>{draft.restored && <Note tone="ok" role="status">{t('draft.restored')}</Note>}
      <section className="card flex flex-col gap-3"><h2>{t('settings.levels')}</h2>{five.map((i) => <div key={i} className="flex flex-wrap items-center gap-3"><input type="color" aria-label={t('settings.colorOf', { n: i + 1 })} disabled={!edit} value={m.levels[i]!.color} onChange={(e) => set({ ...m, levels: swap(m.levels, i, { ...m.levels[i]!, color: e.target.value }) })} className="h-11 w-16 rounded border border-field" /><Text aria-label={t('settings.nameOf', { n: i + 1 })} disabled={!edit} value={m.levels[i]!.name} max={40} className="max-w-xs" onChange={(name) => set({ ...m, levels: swap(m.levels, i, { ...m.levels[i]!, name }) })} /></div>)}</section>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">{scale('probabilities')}{scale('impacts')}</div>
      <section className="card"><h2 className="mb-2">{t('settings.cells')}</h2><div role="region" aria-label={t('settings.cells')} tabIndex={0} className="overflow-x-auto"><table className="w-full min-w-[640px] table-fixed border-separate border-spacing-1 text-sm"><caption className="pb-1 text-left text-muted">{t('matrix.axes')}</caption><thead><tr><td className="w-32" />{five.map((p) => <th key={p} scope="col">{p + 1}. {m.probabilities[p]!.name}</th>)}</tr></thead>
        <tbody>{[...five].reverse().map((i) => <tr key={i}><th scope="row" className="text-left">{i + 1}. {m.impacts[i]!.name}</th>{five.map((p) => { const c = m.levels[m.cells[i]![p]! - 1]!; return <td key={p}><select aria-label={t('settings.cellOf', { impact: m.impacts[i]!.name, probability: m.probabilities[p]!.name })} disabled={!edit} value={m.cells[i]![p]} onChange={(e) => set({ ...m, cells: swap(m.cells, i, swap(m.cells[i]!, p, Number(e.target.value))) })} className="min-h-11 w-full rounded border border-field px-1 font-bold" style={{ backgroundColor: c.color, color: textOn(c.color) }}>{m.levels.map((l, n) => <option key={n} value={n + 1} className="bg-white text-ink">{l.name}</option>)}</select></td>; })}</tr>)}</tbody></table></div></section>
      <ErrorNote error={error} />{edit && <div><Btn kind="primary" disabled={busy || !draft.dirty} onClick={() => void save()}>{t('settings.saveMatrix')}</Btn></div>}</div>
  );
}
