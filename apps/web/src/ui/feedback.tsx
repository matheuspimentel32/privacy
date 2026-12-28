import { createContext, type FormEvent, type ReactNode, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { isMessageKey } from '@csd/shared';
import { api, ApiError, goTo, type Issue } from '../lib/api.js';
import { type T, useI18n } from '../lib/i18n.js';
import { useSession } from '../lib/session.js';
import { Btn, Field, Text } from './form.js';

export const errorText = (t: T, e: ApiError): string => { const k = `error.${e.code}`; return t(isMessageKey(k) ? k : 'error.INTERNAL', { code: e.requestId || '—' }); };
export const issueText = (t: T, code: string): string => { const k = `issue.${code}`; return t(isMessageKey(k) ? k : 'issue.INVALID'); };
export const issueOf = (t: T, issues: Issue[], field: string): string | undefined => { const i = issues.find((x) => x.field === field || x.field.startsWith(`${field}.`)); return i && issueText(t, i.code); };

export function Note({ tone = 'info', children, role }: { tone?: 'info' | 'warn' | 'error' | 'ok'; children: ReactNode; role?: 'alert' | 'status' }) {
  const s = { info: ['border-blue bg-blue-soft', Info], warn: ['border-amber bg-amber-soft', AlertTriangle], error: ['border-red bg-red-soft', AlertTriangle], ok: ['border-green-text bg-green-soft', CheckCircle2] } as const, [cls, Icon] = s[tone];
  return <div role={role} className={`flex gap-2 rounded-r-md border-l-4 px-3 py-2 text-sm ${cls}`}><Icon aria-hidden className="mt-0.5 size-4 shrink-0" /><div className="min-w-0 break-words">{children}</div></div>;
}
export const ErrorNote = ({ error }: { error: ApiError | undefined | null }) => { const { t } = useI18n(); return error ? <Note tone="error" role="alert">{errorText(t, error)}</Note> : null; };

export function Dialog({ title, open, onClose, children }: { title: string; open: boolean; onClose(): void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId(), { t } = useI18n();
  useEffect(() => { const d = ref.current!; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  return (
    <dialog ref={ref} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose(); }} className="m-auto w-[min(560px,calc(100vw-24px))] rounded-lg bg-surface p-0 text-ink">
      {open && <div className="flex flex-col gap-4 p-5">
        <div className="flex items-start justify-between gap-3"><h2 id={id}>{title}</h2><button type="button" onClick={onClose} aria-label={t('ui.close')} className="-m-2 grid size-11 shrink-0 place-items-center rounded-md hover:bg-canvas"><X aria-hidden className="size-5" /></button></div>
        {children}
      </div>}
    </dialog>
  );
}

interface Feedback { toast(m: string): void; confirm(o: { title: string; text: ReactNode; action: string; danger?: boolean }): Promise<boolean>; askReauth(retry?: () => void): void }
const Ctx = createContext<Feedback | null>(null);
export function useFeedback(): Feedback { const c = useContext(Ctx); if (!c) throw new Error('FeedbackProvider ausente'); return c; }
type Ask = { title: string; text: ReactNode; action: string; danger?: boolean; done(v: boolean): void };
export function FeedbackProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n(), [msg, setMsg] = useState<{ text: string; n: number } | null>(null), [ask, setAsk] = useState<Ask | null>(null), [reauth, setReauth] = useState<{ retry?: (() => void) | undefined } | null>(null);
  useEffect(() => { if (!msg) return; const h = setTimeout(() => setMsg(null), 6000); return () => clearTimeout(h); }, [msg]);
  const toast = useCallback((text: string) => setMsg((m) => ({ text, n: (m?.n ?? 0) + 1 })), []), confirm = useCallback((o: Omit<Ask, 'done'>) => new Promise<boolean>((done) => setAsk({ ...o, done })), []), askReauth = useCallback((retry?: () => void) => setReauth({ retry }), []);
  const value = useMemo(() => ({ toast, confirm, askReauth }), [toast, confirm, askReauth]), answer = (v: boolean) => { ask?.done(v); setAsk(null); };
  return (
    <Ctx.Provider value={value}>
      {children}
      <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center px-3">{msg && <div key={msg.n} className="pointer-events-auto flex items-center gap-2 rounded-md bg-navy px-4 py-3 text-sm text-white"><CheckCircle2 aria-hidden className="size-4 text-green" />{msg.text}</div>}</div>
      <Dialog title={ask?.title ?? ''} open={!!ask} onClose={() => answer(false)}>
        <div>{ask?.text}</div>
        <div className="flex flex-wrap justify-end gap-2"><Btn onClick={() => answer(false)}>{t('ui.cancel')}</Btn><Btn kind={ask?.danger ? 'danger' : 'primary'} onClick={() => answer(true)}>{ask?.action}</Btn></div>
      </Dialog>
      <Dialog title={t('reauth.title')} open={!!reauth} onClose={() => setReauth(null)}><Reauth done={() => { const r = reauth?.retry; setReauth(null); r?.(); }} /></Dialog>
    </Ctx.Provider>
  );
}
function Reauth({ done }: { done(): void }) {
  const { t } = useI18n(), { me, refresh } = useSession(), [password, setPassword] = useState(''), [code, setCode] = useState(''), [error, setError] = useState<ApiError | null>(null);
  if (me?.kind !== 'root') return <><p>{t('reauth.text')}</p><div className="flex justify-end"><Btn kind="primary" onClick={() => goTo('/api/auth/reauth')}>{t('reauth.action')}</Btn></div></>;
  const send = async (e: FormEvent) => { e.preventDefault(); try { await api.post('/auth/root/reauth', { password, code }); await refresh(); done(); } catch (x) { setError(x as ApiError); } };
  return (
    <form onSubmit={(e) => void send(e)} className="flex flex-col gap-3"><p>{t('reauth.root')}</p><ErrorNote error={error} />
      <Field label={t('login.password')}>{(p) => <Text {...p} type="password" autoComplete="current-password" value={password} onChange={setPassword} max={200} />}</Field>
      <Field label={t('login.code')}>{(p) => <Text {...p} inputMode="numeric" autoComplete="one-time-code" value={code} onChange={setCode} max={6} />}</Field>
      <div className="flex justify-end"><Btn kind="primary" type="submit">{t('reauth.action')}</Btn></div>
    </form>
  );
}
/** Executa uma ação: evita duplo clique, mostra o erro e pede a confirmação de identidade quando preciso. */
export function useAction() {
  const { toast, askReauth } = useFeedback(), [busy, setBusy] = useState(false), [error, setError] = useState<ApiError | null>(null), lock = useRef(false);
  const run = useCallback(async (fn: () => Promise<unknown>, ok?: string): Promise<boolean> => {
    if (lock.current) return false;
    lock.current = true; setBusy(true); setError(null);
    try { await fn(); if (ok) toast(ok); return true; } catch (e) {
      const x = e instanceof ApiError ? e : new ApiError('INTERNAL', 500);
      if (x.code === 'REAUTH_REQUIRED') askReauth(); else setError(x);
      return false;
    } finally { lock.current = false; setBusy(false); }
  }, [toast, askReauth]);
  return { run, busy, error, issues: error?.issues ?? [], clear: useCallback(() => setError(null), []) };
}
