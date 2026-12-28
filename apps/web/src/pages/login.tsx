import { type FormEvent, useEffect, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router';
import { api, ApiError } from '../lib/api.js';
import { BrandMark, logoUrl, useBrand } from '../lib/brand.js';
import { clearDrafts } from '../lib/hooks.js';
import { useI18n } from '../lib/i18n.js';
import { useSession } from '../lib/session.js';
import { TopBar } from '../ui/bar.js';
import { Loading } from '../ui/data.js';
import { ErrorNote, errorText, Note, useAction } from '../ui/feedback.js';
import { Btn, Field, Text } from '../ui/form.js';

const inside = (v: string | null): string => (v && /^\/(?![/\\])/.test(v) ? v : '/');
const Frame = ({ title, children }: { title: string; children: React.ReactNode }) => {
  const { logo } = useBrand();
  return <div className="min-h-screen"><TopBar />
    <main className="mx-auto w-full max-w-[448px] px-4 pb-8 pt-8 sm:pt-16"><div className="rounded-xl border border-line bg-surface p-6 sm:p-8"><p className="mb-6 text-2xl font-bold">{logo ? <BrandMark src={logoUrl(logo)} dark={logo.dark} className={logo.dark ? '' : 'px-0!'} /> : 'CSD BR'}</p><h1 className="mb-1">{title}</h1>{children}</div></main></div>;
};
const Microsoft = () => <svg aria-hidden viewBox="0 0 21 21" className="size-5 shrink-0"><path fill="#f25022" d="M0 0h10v10H0z" /><path fill="#7fba00" d="M11 0h10v10H11z" /><path fill="#00a4ef" d="M0 11h10v10H0z" /><path fill="#ffb900" d="M11 11h10v10H11z" /></svg>;
interface Options { sso: boolean; root: boolean; environment: string }
export function LoginPage() {
  const { t } = useI18n(), { me, loading, refresh } = useSession(), [q] = useSearchParams(), back = inside(q.get('returnTo')), error = q.get('erro');
  const [opt, setOpt] = useState<Options | null>(null), [failed, setFailed] = useState<ApiError | null>(null), [f, setF] = useState({ username: '', password: '', code: '' }), [askCode, setAskCode] = useState(false);
  useEffect(() => { api.get<Options>('/auth/options').then(setOpt, (e: ApiError) => setFailed(e)); if (q.get('saiu')) clearDrafts(); }, [q]);
  if (me && !loading) return <Navigate replace to={back} />;
  const send = async (e: FormEvent) => {
    e.preventDefault(); setFailed(null);
    try { await api.post('/auth/root/login', { username: f.username, password: f.password, ...(f.code ? { code: f.code } : {}) }); await refresh(); } catch (x) { const err = x as ApiError; if (err.code === 'CODE_REQUIRED') setAskCode(true); setFailed(err); }
  };
  const form = (
    <form onSubmit={(e) => void send(e)} className="flex flex-col gap-4"><ErrorNote error={failed} />
      <Field label={t('login.user')}>{(p) => <Text {...p} autoComplete="username" value={f.username} onChange={(username) => setF({ ...f, username })} max={100} />}</Field>
      <Field label={t('login.password')}>{(p) => <Text {...p} type="password" autoComplete="current-password" value={f.password} onChange={(password) => setF({ ...f, password })} max={200} />}</Field>
      {askCode && <Field label={t('login.code')}>{(p) => <Text {...p} inputMode="numeric" autoComplete="one-time-code" value={f.code} onChange={(code) => setF({ ...f, code })} max={6} />}</Field>}
      <div><Btn type="submit" kind="primary">{t('login.enter')}</Btn></div></form>
  );
  return (
    <Frame title={t('login.enter')}>
      <p className="mb-5 text-muted">{t(opt && opt.environment !== 'PRD' ? 'login.test' : 'login.intro')}</p>
      <div className="flex flex-col gap-5">
        {error && <Note tone="error" role="alert">{errorText(t, new ApiError(error, 0))}</Note>}{q.get('saiu') && <Note tone="ok" role="status">{t('login.out')}</Note>}
        {!opt && !failed && <Loading />}
        {opt?.sso && <a href={`/api/auth/login?returnTo=${encodeURIComponent(back)}`} className="flex min-h-12 items-center justify-center gap-3 rounded-md border border-field bg-white px-4 font-bold text-ink no-underline hover:bg-canvas"><Microsoft />{t('login.sso')}</a>}
        {opt && !opt.sso && <Note>{t('login.noSso')}</Note>}
        {!opt?.root ? <ErrorNote error={failed} /> : !opt.sso ? form : <details className="border-t border-line pt-2"><summary className="min-h-11 py-2.5 text-link">{t('login.root')}</summary><p className="mb-4 mt-1 text-[15px] text-muted">{t('login.rootText')}</p>{form}</details>}
      </div>
    </Frame>
  );
}
/** Primeiro acesso da root: troca de senha e autenticador, sem opção de pular. */
export function RootSetupPage() {
  const { t } = useI18n(), { me, refresh } = useSession(), { run, busy, error } = useAction(), [p1, setP1] = useState(''), [p2, setP2] = useState(''), [code, setCode] = useState(''), [totp, setTotp] = useState<{ qr: string; secret: string } | null>(null), stage = me?.stage, differ = p2 !== '' && p1 !== p2;
  useEffect(() => { const ask = (e: BeforeUnloadEvent) => e.preventDefault(); window.addEventListener('beforeunload', ask); return () => window.removeEventListener('beforeunload', ask); }, []);
  useEffect(() => { if (stage === 'TOTP') void run(async () => setTotp(await api.post('/auth/root/totp/setup'))); }, [stage, run]);
  const save = (e: FormEvent) => { e.preventDefault(); if (p1 && p1 === p2) void run(async () => { await api.post('/auth/root/password', { password: p1 }); await refresh(); }); };
  const confirm = (e: FormEvent) => { e.preventDefault(); void run(async () => { await api.post('/auth/root/totp', { code }); await refresh(); }); };
  return (
    <Frame title={t(stage === 'PASSWORD' ? 'root.passwordTitle' : 'root.totpTitle')}>{stage === 'PASSWORD' ? (
      <form onSubmit={save} className="flex flex-col gap-4"><p>{t('root.passwordIntro')}</p><ErrorNote error={error} />
        <Field label={t('root.newPassword')} hint={t('root.passwordRule')}>{(p) => <Text {...p} type="password" autoComplete="new-password" value={p1} onChange={setP1} max={200} />}</Field>
        <Field label={t('root.repeatPassword')} error={differ ? t('root.passwordDiffer') : undefined}>{(p) => <Text {...p} type="password" autoComplete="new-password" value={p2} onChange={setP2} max={200} />}</Field>
        <Note>{t('root.vault')}</Note><Btn type="submit" kind="primary" disabled={busy || !p1 || p1 !== p2}>{t('root.savePassword')}</Btn></form>
    ) : (
      <form onSubmit={confirm} className="flex flex-col gap-4"><p>{t('root.totpIntro')}</p><ErrorNote error={error} />
        {totp && <><img src={totp.qr} width={220} height={220} alt={t('root.qr')} className="self-center" /><p className="text-sm">{t('root.secret')} <code className="break-all font-bold">{totp.secret}</code></p></>}
        <Field label={t('login.code')}>{(p) => <Text {...p} inputMode="numeric" autoComplete="one-time-code" value={code} onChange={setCode} max={6} />}</Field>
        <Btn type="submit" kind="primary" disabled={busy || code.length !== 6}>{t('root.confirm')}</Btn></form>
    )}</Frame>
  );
}
