import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { Check, ChevronLeft, ChevronRight, Loader2, TriangleAlert, X } from 'lucide-react';
import { Link } from 'react-router';
import { type ActivityDisplayStatus, type DpiaDisplayStatus, isPosition, levelOf, PAGE_SIZE, type Position, type RequestStatus, type RiskMatrix, textOn } from '@csd/shared';
import type { ApiError } from '../lib/api.js';
import { useI18n } from '../lib/i18n.js';
import { ErrorNote } from './feedback.js';
import { Btn } from './form.js';

export function Page({ title, intro, actions, back, children }: { title: string; intro?: ReactNode; actions?: ReactNode; back?: { to: string; label: string }; children: ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-4">
      {back && <Link to={back.to} className="inline-flex min-h-6 items-center gap-1 self-start text-sm"><ChevronLeft aria-hidden className="size-4" />{back.label}</Link>}
      <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><h1 className="break-words">{title}</h1>{intro && <p className="mt-1 text-muted">{intro}</p>}</div>{actions && <div className="flex flex-wrap gap-2">{actions}</div>}</div>
      {children}
    </div>
  );
}
export function Loading() { const { t } = useI18n(); return <p role="status" className="flex items-center gap-2 p-4 text-muted"><Loader2 aria-hidden className="size-5 animate-spin" />{t('ui.loading')}</p>; }
/** Carregando, erro ou conteúdo. */
export function Loaded<R>({ load, children }: { load: { data: R | undefined; error: ApiError | undefined }; children(d: R): ReactNode }) {
  if (load.error) return load.error.status === 404 ? <NotFound /> : <ErrorNote error={load.error} />;
  return load.data === undefined ? <Loading /> : children(load.data);
}
export function NotFound() { const { t } = useI18n(); return <div className="card mx-auto w-full max-w-xl text-center"><h1 className="mb-2">{t('notFound.title')}</h1><p>{t('error.NOT_FOUND')}</p><p className="mt-3"><Link to="/">{t('notFound.home')}</Link></p></div>; }
export const Empty = ({ children }: { children: ReactNode }) => <div className="rounded-lg border border-dashed border-field bg-surface p-6 text-center text-muted">{children}</div>;
const ROLES = { table: 'table', thead: 'rowgroup', tbody: 'rowgroup', tr: 'row', 'thead th': 'columnheader', td: 'cell' };
/**
 * Tabela com rolagem própria: a página nunca rola na horizontal. No celular, as linhas viram blocos:
 * cada célula leva o nome da coluna, e os papéis mantêm a leitura como tabela.
 */
export function Table({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLTableElement>(null);
  useLayoutEffect(() => {
    const table = ref.current!, heads = [...table.querySelectorAll<HTMLElement>('thead th')].map((h) => h.textContent.trim());
    for (const [q, role] of Object.entries(ROLES)) for (const e of q === 'table' ? [table] : table.querySelectorAll(q)) e.setAttribute('role', role);
    for (const row of table.querySelectorAll('tbody tr')) [...row.children].forEach((c, i) => { if (heads[i]) c.setAttribute('data-label', heads[i]); else c.removeAttribute('data-label'); });
  });
  return <div role="region" aria-label={label} tabIndex={0} className="overflow-x-auto rounded-lg border border-line bg-surface"><table ref={ref} className="tbl">{children}</table></div>;
}
export function Pager({ page, total, size = PAGE_SIZE, onPage }: { page: number; total: number; size?: number; onPage(p: number): void }) {
  const { t } = useI18n(), last = Math.max(1, Math.ceil(total / size));
  if (total <= size && page === 1) return <p className="text-sm text-muted">{t('ui.count', { n: total })}</p>;
  return (
    <nav aria-label={t('ui.pages')} className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm text-muted">{t('ui.range', { a: Math.min(total, (page - 1) * size + 1), b: Math.min(total, page * size), n: total })}</p>
      <div className="flex gap-2"><Btn disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft aria-hidden className="size-4" />{t('ui.previous')}</Btn><Btn disabled={page >= last} onClick={() => onPage(page + 1)}>{t('ui.next')}<ChevronRight aria-hidden className="size-4" /></Btn></div></nav>
  );
}
const TONE = { ok: 'bg-green-soft text-green-text', warn: 'bg-amber-soft text-amber', bad: 'bg-red-soft text-red', info: 'bg-blue-soft text-brand-dark', off: 'bg-off text-ink' } as const, SIGN = { ok: Check, warn: TriangleAlert, bad: X, info: null, off: null } as const;
/** Etiqueta: símbolo e texto, para a cor não ser a única informação. */
export function Chip({ tone = 'off', children }: { tone?: keyof typeof TONE; children: ReactNode }) { const Sign = SIGN[tone]; return <span className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-sm font-bold ${TONE[tone]}`}>{Sign && <Sign aria-hidden className="size-3.5 shrink-0" strokeWidth={3} />}<span>{children}</span></span>; }
export function ActivityChip({ status }: { status: ActivityDisplayStatus }) { const { t } = useI18n(); return <Chip tone={({ PENDING: 'warn', REVIEWED: 'ok', RETURNED: 'bad', EXPIRED: 'bad' } as const)[status]}>{t(`status.activity.${status}`)}</Chip>; }
export function DpiaChip({ status }: { status: DpiaDisplayStatus }) { const { t } = useI18n(); return <Chip tone={({ DRAFT: 'info', PENDING: 'warn', RISK_ANALYSIS: 'warn', RISK_ACCEPTANCE: 'warn', APPROVED: 'ok', ACCEPTED: 'ok', ACCEPTANCE_EXPIRED: 'bad', RETURNED: 'bad', CANCELED: 'off' } as const)[status]}>{t(`status.dpia.${status}`)}</Chip>; }
export function RequestChip({ status }: { status: RequestStatus }) { const { t } = useI18n(); return <Chip tone={({ RECEIVED: 'info', IN_ANALYSIS: 'warn', ANSWERED: 'ok', CLOSED: 'off' } as const)[status]}>{t(`status.request.${status}`)}</Chip>; }
/** Nível de risco sempre com o nome. Contorno tracejado enquanto não aprovado. */
export function Risk({ name, color, proposed }: { name: string; color: string; proposed?: boolean }) {
  const { t } = useI18n();
  return <span className={`inline-flex flex-wrap items-center gap-1 ${proposed ? 'rounded-md border-2 border-dashed border-field p-0.5' : ''}`}><span className="inline-block whitespace-nowrap rounded px-2 py-0.5 text-[13px] font-bold" style={{ backgroundColor: color, color: textOn(color) }}>{name}</span>{proposed && <span className="pr-1 text-xs">{t('dpia.proposed')}</span>}</span>;
}
/** Matriz 5x5: impacto na vertical, probabilidade na horizontal. Com onPick, cada posição é um botão. */
export function Matrix({ matrix: m, value, onPick, allowed, marks = [], label }: { matrix: RiskMatrix; value?: Position | null; onPick?(p: Position): void; allowed?(p: Position): boolean; marks?: { pos: Position | null; text: string }[]; label: string }) {
  const { t } = useI18n(), five = [1, 2, 3, 4, 5];
  return (
    <div role="region" aria-label={label} tabIndex={0} className="max-w-full overflow-x-auto"><table className="w-full min-w-[490px] table-fixed border-separate border-spacing-1 text-center text-[13px]">
      <caption className="pb-1 text-left text-sm text-muted">{t('matrix.axes')}</caption>
      <thead><tr><td className="w-24" />{five.map((p) => <th key={p} scope="col" title={m.probabilities[p - 1]!.description} className="px-1 pb-1 align-bottom font-bold">{p}. {m.probabilities[p - 1]!.name}</th>)}</tr></thead>
      <tbody>{[...five].reverse().map((i) => (
        <tr key={i}><th scope="row" title={m.impacts[i - 1]!.description} className="pr-2 text-left font-bold">{i}. {m.impacts[i - 1]!.name}</th>
          {five.map((p) => {
            const lv = m.levels[levelOf(m, { p, i }) - 1]!, on = isPosition(value) && value.p === p && value.i === i, ok = !allowed || allowed({ p, i }), here = marks.filter((x) => x.pos?.p === p && x.pos.i === i).map((x) => x.text);
            const mark = here.join(' / ') || (on ? t('matrix.chosen') : ''), style = { backgroundColor: lv.color, color: textOn(lv.color) }, body = <><span className="block">{lv.name}</span>{mark && <span className="mt-0.5 inline-block rounded bg-white px-1 text-[11px] font-bold">{mark}</span>}</>;
            const cls = `block min-h-14 w-full rounded px-1 py-1 ${on || here.length ? 'outline-3 outline-ink' : ''}`;
            return <td key={p} className="p-0">{onPick ? <button type="button" disabled={!ok} aria-pressed={on} onClick={() => onPick({ p, i })} className={`${cls} ${ok ? 'hover:brightness-95' : 'opacity-25'}`} style={style}><span className="sr-only">{t('matrix.cell', { impact: m.impacts[i - 1]!.name, probability: m.probabilities[p - 1]!.name })} </span>{body}</button> : <div className={cls} style={style}>{body}</div>}</td>;
          })}</tr>
      ))}</tbody>
    </table></div>
  );
}
export function Steps({ names, current, onGo, bad = [], done }: { names: string[]; current: number; onGo(n: number): void; bad?: number[]; done?(n: number): boolean }) {
  const { t } = useI18n();
  return (
    <ol className="flex flex-wrap gap-1.5">{names.map((n, i) => (
      <li key={i}><button type="button" aria-current={i === current ? 'step' : undefined} disabled={done ? !done(i) : false} onClick={() => onGo(i)} className={`min-h-11 rounded-md border px-3 py-1.5 text-left text-sm disabled:opacity-60 ${i === current ? 'border-brand bg-brand font-bold text-white' : 'border-line bg-white'}`}>{i + 1}. {n}{bad.includes(i) && <span className={i === current ? 'text-white' : 'text-red'}> ({t('ui.incomplete')})</span>}</button></li>
    ))}</ol>
  );
}
export const Tabs = <V extends string>({ value, onChange, tabs }: { value: V; onChange(v: V): void; tabs: { value: V; label: string }[] }) => (
  <div className="flex flex-wrap gap-1 border-b border-line">{tabs.map((x) => <button key={x.value} type="button" aria-current={x.value === value ? 'true' : undefined} onClick={() => onChange(x.value)} className={`min-h-11 border-b-[3px] px-3 py-2 ${x.value === value ? 'border-green font-bold text-ink' : 'border-transparent text-link'}`}>{x.label}</button>)}</div>
);
export const Facts = ({ items }: { items: [string, ReactNode][] }) => <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">{items.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-sm text-muted">{k}</dt><dd className="break-words">{v === '' || v === null || v === undefined ? '—' : v}</dd></div>)}</dl>;
