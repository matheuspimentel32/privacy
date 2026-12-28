import type { Blocker } from 'react-router';
import { type CustomValues, FIELDS, type FieldModule, type FormConfig, isMessageKey, type MessageKey } from '@csd/shared';
import type { Issue } from '../lib/api.js';
import type { T } from '../lib/i18n.js';
import { useI18n } from '../lib/i18n.js';
import { issueOf, Dialog } from '../ui/feedback.js';
import { Btn, type Chosen, Combo, Field, type Option, Text, toInput } from '../ui/form.js';

export interface FormData { config: FormConfig & { steps: string[] | null }; lists: Record<string, Option[]> }
export type CustomState = Record<string, string | Chosen[]>;
export interface CustomRow { fieldId: number; text: string | null; item: { id: number; name: string } | null }
/** Nome e ajuda do campo: vale o texto da Administração, se houver. */
export const labelOf = (t: T, c: FormConfig, m: FieldModule, k: string): string => c.fields[k]?.label || t(`field.${m}.${k}` as MessageKey);
export const helpOf = (t: T, c: FormConfig, m: FieldModule, k: string): string | undefined => { const d = `help.${m}.${k}`; return c.fields[k]?.help || (isMessageKey(d) ? t(d) : undefined); };
export const stepNames = (t: T, m: 'inventory' | 'dpia', c: { steps: string[] | null }): string[] => c.steps ?? Array.from({ length: m === 'dpia' ? 7 : 5 }, (_, i) => t(`step.${m}.${i}` as MessageKey));
export const shown = (c: FormConfig, k: string): boolean => c.fields[k]?.visible !== false;
export const requiredOf = (c: FormConfig, k: string): boolean => !!c.fields[k]?.required;
export const customState = (rows: CustomRow[]): CustomState => { const o: CustomState = {}; for (const r of rows) { const k = String(r.fieldId); if (r.item) o[k] = [...((o[k] as Chosen[] | undefined) ?? []), { id: r.item.id, name: r.item.name }]; else o[k] = r.text ?? ''; } return o; };
export function customInput(s: CustomState, c: FormConfig): CustomValues { const on = new Set(c.custom.filter((x) => x.active).map((x) => String(x.id))); return Object.fromEntries(Object.entries(s).filter(([k]) => on.has(k)).map(([k, v]) => [k, typeof v === 'string' ? v : toInput(v)])); }
export const customText = (rows: CustomRow[], id: number): string => rows.filter((r) => r.fieldId === id).map((r) => r.item?.name ?? r.text ?? '').join(', ');

export function CustomFields({ form, step, value, onChange, issues }: { form: FormData; step: number; value: CustomState; onChange(v: CustomState): void; issues: Issue[] }) {
  const { t } = useI18n();
  return form.config.custom.filter((c) => c.active && c.step === step).map((c) => {
    const k = String(c.id), v = value[k];
    return <Field key={c.id} label={c.name} required={c.required} error={issueOf(t, issues, `custom:${c.id}`)}>{(p) => (c.type === 'TEXT' ? <Text {...p} value={typeof v === 'string' ? v : ''} max={200} onChange={(x) => onChange({ ...value, [k]: x })} /> : <Combo {...p} label={c.name} single={c.type === 'SINGLE'} value={Array.isArray(v) ? v : []} options={form.lists[`custom:${c.id}`] ?? []} onChange={(x) => onChange({ ...value, [k]: x })} />)}</Field>;
  });
}
export const fieldsOfStep = (m: FieldModule, step: number): string[] => FIELDS[m].filter((f) => f.step === step).map((f) => f.key);
export function LeaveDialog({ blocker }: { blocker: Blocker }) {
  const { t } = useI18n(), open = blocker.state === 'blocked';
  return <Dialog title={t('leave.title')} open={open} onClose={() => blocker.reset?.()}><p>{t('leave.text')}</p><div className="flex flex-wrap justify-end gap-2"><Btn onClick={() => blocker.reset?.()}>{t('leave.stay')}</Btn><Btn kind="danger" onClick={() => blocker.proceed?.()}>{t('leave.go')}</Btn></div></Dialog>;
}
