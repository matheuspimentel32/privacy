import { type ButtonHTMLAttributes, type InputHTMLAttributes, type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { fold } from '@csd/shared';
import { useI18n } from '../lib/i18n.js';

const KIND = {
  primary: 'bg-brand text-white border-brand hover:bg-brand-dark font-bold', secondary: 'bg-white text-link border-brand hover:bg-blue-soft font-bold', danger: 'bg-red text-white border-red hover:brightness-90 font-bold', link: 'btn-link border-transparent text-link underline underline-offset-2 hover:bg-canvas',
} as const;
export const btnClass = (kind: keyof typeof KIND = 'secondary'): string => `inline-flex min-h-11 items-center justify-center gap-2 rounded-md border px-4 py-2 disabled:opacity-55 ${kind === 'link' ? '' : 'no-underline'} ${KIND[kind]}`;
export function Btn({ kind = 'secondary', className = '', type = 'button', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: keyof typeof KIND }) {
  return <button type={type} className={`${btnClass(kind)} ${className}`} {...p} />;
}
/** Ícone "i": abre a explicação ao clicar, sem depender do mouse parado. */
export function InfoTip({ text, label }: { text: string; label: string }) {
  const { t } = useI18n(), [open, setOpen] = useState(false), id = useId();
  return (
    <>
      <button type="button" aria-expanded={open} aria-controls={id} aria-label={t('ui.about', { name: label })} onClick={() => setOpen(!open)} onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }} className="relative inline-grid size-5 shrink-0 place-items-center rounded-full border border-link align-middle font-serif text-xs font-bold italic text-link after:absolute after:-inset-3 after:content-['']">i</button>
      <span id={id} hidden={!open} className="basis-full rounded-md bg-blue-soft px-3 py-2 text-sm font-normal text-ink">{text}</span>
    </>
  );
}
interface FieldProps { id: string; 'aria-invalid': boolean; 'aria-describedby': string | undefined; required: boolean | undefined }
export function Field({ label, help, hint, required, error, children, group }: { label: string; help?: string | undefined; hint?: ReactNode; required?: boolean | undefined; error?: string | undefined; group?: boolean; children(p: FieldProps): ReactNode }) {
  const id = useId(), { t } = useI18n(), describe = [error && `${id}-e`, hint && `${id}-h`].filter(Boolean).join(' ') || undefined;
  const title = <>{label}{required && <span aria-hidden className="text-red"> *</span>}</>;
  return (
    <div role={group ? 'group' : undefined} aria-labelledby={group ? `${id}-l` : undefined} className="flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2 font-bold">{group ? <span id={`${id}-l`}>{title}</span> : <label htmlFor={id}>{title}</label>}{help && <InfoTip text={help} label={label} />}</div>
      {children({ id, 'aria-invalid': !!error, 'aria-describedby': describe, required })}
      {hint && <p id={`${id}-h`} className="text-sm text-muted">{hint}</p>}
      {error && <p id={`${id}-e`} className="text-sm font-bold text-red">{error === 'REQUIRED' ? t('issue.REQUIRED') : error}</p>}
    </div>
  );
}
type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value' | 'max'> & { value: string; onChange(v: string): void; max?: number };
export const Text = ({ onChange, max, required, className = '', ...p }: InputProps) => <input {...p} aria-required={required} maxLength={max} className={`input ${className}`} onChange={(e) => onChange(e.target.value)} />;
export function Area({ value, onChange, max, rows = 4, required, ...p }: { value: string; onChange(v: string): void; max: number; rows?: number; required?: boolean | undefined; id?: string; placeholder?: string; 'aria-invalid'?: boolean; 'aria-describedby'?: string | undefined; disabled?: boolean }) {
  const { t } = useI18n();
  return <div><textarea {...p} aria-required={required} rows={rows} maxLength={max} value={value} className="input block" onChange={(e) => onChange(e.target.value)} /><p className="mt-1 text-right text-xs text-muted">{t('ui.chars', { n: value.length, max })}</p></div>;
}
export const NumberInput = ({ value, onChange, min, limit, required, ...p }: { value: number; onChange(v: number): void; min: number; limit: number; id?: string; required?: boolean | undefined; 'aria-invalid'?: boolean; 'aria-describedby'?: string | undefined; disabled?: boolean }) => <input {...p} aria-required={required} type="number" min={min} max={limit} value={Number.isNaN(value) ? '' : value} className="input max-w-40" onChange={(e) => onChange(e.target.valueAsNumber)} />;
export function Select<V extends string>({ value, onChange, options, empty, required, className = '', ...p }: { value: V | ''; onChange(v: V | ''): void; options: { value: V; label: string }[]; empty?: string | undefined; id?: string; required?: boolean | undefined; className?: string; 'aria-label'?: string; 'aria-invalid'?: boolean; 'aria-describedby'?: string | undefined; disabled?: boolean }) {
  return <select {...p} aria-required={required} value={value} className={`input ${className}`} onChange={(e) => onChange(e.target.value as V)}>{empty !== undefined && <option value="">{empty}</option>}{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>;
}
export function Choice<V extends string>({ value, onChange, options, name, disabled, wide }: { wide?: boolean; value: V | null; onChange(v: V): void; options: { value: V; label: string; help?: string }[]; name?: string; disabled?: boolean }) {
  const auto = useId(), group = name ?? auto;
  return (
    <div className={wide ? 'grid grid-cols-1 gap-2 lg:grid-cols-2' : 'flex flex-wrap gap-2'}>
      {options.map((o) => (
        <label key={o.value} className={`field-box flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 py-2 ${value === o.value ? 'border-brand bg-blue-soft font-bold' : 'border-field bg-white'}`}>
          <input type="radio" name={group} disabled={disabled} checked={value === o.value} onChange={() => onChange(o.value)} className="size-4 shrink-0 accent-brand" /><span>{o.label}{o.help && <span className="block whitespace-pre-line text-sm font-normal text-muted">{o.help}</span>}</span>
        </label>
      ))}
    </div>
  );
}
export function YesNo({ value, onChange, disabled }: { value: boolean | null; onChange(v: boolean): void; disabled?: boolean }) {
  const { t } = useI18n();
  return <Choice value={value === null ? null : value ? 'y' : 'n'} onChange={(v) => onChange(v === 'y')} options={[{ value: 'y', label: t('ui.yes') }, { value: 'n', label: t('ui.no') }]} {...(disabled ? { disabled } : {})} />;
}
export const Check = ({ checked, onChange, children, disabled }: { checked: boolean; onChange(v: boolean): void; children: ReactNode; disabled?: boolean }) => <label className="flex min-h-11 items-center gap-2"><input type="checkbox" className="size-5 shrink-0 accent-brand" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /><span>{children}</span></label>;

export interface Option { id: number; name: string; description?: string; descriptionSensitive?: string; appliesCommon?: boolean; appliesSensitive?: boolean; marker?: string | null; recognition?: string; recognizedOn?: string | null }
/** Item da lista, com id, ou texto digitado, que vira sugestão. */
export type Chosen = { id: number; name: string; marker?: string | null; appliesSensitive?: boolean } | { text: string; name: string };
export const toInput = (c: Chosen[]): ({ id: number } | { text: string })[] => c.map((x) => ('id' in x ? { id: x.id } : { text: x.text }));
const same = (a: Chosen, b: Chosen): boolean => ('id' in a && 'id' in b ? a.id === b.id : fold(a.name) === fold(b.name));

/** Menu com digitação: abre ao clicar, filtra, Enter adiciona, "×" remove, setas navegam e Esc fecha. */
export function Combo({ value, onChange, options, single, allowNew, describe, id, label, emptyText, ...aria }: { value: Chosen[]; onChange(v: Chosen[]): void; options: Option[]; single?: boolean; allowNew?: boolean; describe?: (o: Option) => string; emptyText?: string | undefined; label: string; id?: string; required?: boolean | undefined; 'aria-invalid'?: boolean; 'aria-describedby'?: string | undefined }) {
  const { t } = useI18n(), auto = useId(), listId = `${auto}-l`, box = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState(''), [open, setOpen] = useState(false), [at, setAt] = useState(0);
  const k = fold(q), free = options.filter((o) => !value.some((v) => 'id' in v && v.id === o.id) && (!k || fold(o.name).includes(k)));
  const exact = options.some((o) => fold(o.name) === k) || value.some((v) => fold(v.name) === k), rows: (Option | { text: string })[] = [...free, ...(allowNew && k && !exact ? [{ text: q.trim().replace(/\s+/g, ' ') }] : [])], active = Math.min(at, rows.length - 1);
  useEffect(() => {
    if (!open) return;
    const out = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', out); return () => document.removeEventListener('pointerdown', out);
  }, [open]);
  useEffect(() => { if (open) document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' }); }, [open, active, listId]);
  const add = (r: Option | { text: string }) => {
    const c: Chosen = 'text' in r ? { text: r.text, name: r.text } : { id: r.id, name: r.name, marker: r.marker ?? null, appliesSensitive: r.appliesSensitive ?? false };
    onChange(single ? [c] : [...value.filter((v) => !same(v, c)), c]); setQ(''); setAt(0); if (single) setOpen(false); input.current?.focus();
  };
  const remove = (v: Chosen) => { onChange(value.filter((x) => x !== v)); input.current?.focus(); };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!open) { setOpen(true); return; } const n = rows.length; if (n) setAt((active + (e.key === 'ArrowDown' ? 1 : n - 1)) % n); }
    else if (e.key === 'Enter') { if (open || q) { e.preventDefault(); const r = rows[active]; if (open && r) add(r); } }
    else if (e.key === 'Escape') { if (open) { e.preventDefault(); e.stopPropagation(); setOpen(false); } }
    else if (e.key === 'Backspace' && !q && value.length) remove(value.at(-1)!);
    else if (e.key === 'Tab') setOpen(false);
  };
  return (
    <div ref={box} className="relative">
      <div onClick={() => { setOpen(true); input.current?.focus(); }} className={`field-box flex min-h-11 cursor-text flex-wrap items-center gap-1.5 rounded-md border bg-white px-2 py-1.5 pr-9 ${aria['aria-invalid'] ? 'border-2 border-red' : 'border-field'}`}>
        {value.map((v) => (
          <span key={'id' in v ? v.id : v.text} className="inline-flex max-w-full items-center rounded-md bg-blue-soft pl-2 text-sm"><span className="min-w-0 break-words py-1">{v.name}{'text' in v && <em className="ml-1 text-muted">{t('ui.new')}</em>}</span>
            <button type="button" aria-label={t('ui.removeItem', { name: v.name })} onClick={(e) => { e.stopPropagation(); remove(v); }} className="grid size-8 shrink-0 place-items-center rounded-md hover:bg-line"><X aria-hidden className="size-4" /></button></span>
        ))}
        <input ref={input} id={id} role="combobox" aria-label={label} aria-expanded={open} aria-controls={listId} aria-autocomplete="list" aria-activedescendant={open && rows[active] ? `${listId}-${active}` : undefined} aria-invalid={aria['aria-invalid']} aria-describedby={aria['aria-describedby']} aria-required={aria.required}
          autoComplete="off" maxLength={120} value={q} placeholder={value.length ? '' : t(allowNew ? 'ui.selectOrType' : 'ui.select')} onChange={(e) => { setQ(e.target.value); setAt(0); setOpen(true); }} onKeyDown={key} className="min-h-8 min-w-24 flex-1 bg-transparent px-1 outline-none" />
        <ChevronDown aria-hidden className="pointer-events-none absolute right-2.5 top-3.5 size-4" />
      </div>
      <ul id={listId} role="listbox" aria-label={label} hidden={!open} className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-md border border-field bg-white py-1">
        {rows.map((r, i) => (
          <li key={'text' in r ? 'new' : r.id} id={`${listId}-${i}`} role="option" aria-selected={i === active} onPointerMove={() => setAt(i)} onClick={() => add(r)} className={`min-h-11 cursor-pointer px-3 py-2 ${i === active ? 'bg-blue-soft' : ''}`}>
            {'text' in r ? t('ui.addNew', { name: r.text }) : <>{r.name}{(describe?.(r) ?? r.description) && <span className="block text-sm text-muted">{describe?.(r) ?? r.description}</span>}</>}
          </li>
        ))}
        {!rows.length && <li role="option" aria-selected={false} aria-disabled className="px-3 py-2 text-sm text-muted">{options.length ? t('ui.noOption') : (emptyText ?? t('ui.emptyList'))}</li>}
      </ul>
    </div>
  );
}
