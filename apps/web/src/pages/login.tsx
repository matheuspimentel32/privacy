import { type FormEvent, useEffect, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router';
import { api, ApiError } from '../lib/api.js';
import { BrandMark, logoUrl, useBrand } from '../lib/brand.js';
import { clearDrafts } from '../lib/hooks.js';
import { useI18n } from '../lib/i18n.js';
import { useSession } from '../lib/session.js';
import { LanguageSelect } from '../app.js';
import { Loading } from '../ui/data.js';
import { ErrorNote, errorText, Note, useAction } from '../ui/feedback.js';
import { Btn, Field, Text } from '../ui/form.js';

const inside = (v: string | null): string => (v && /^\/(?![/\\])/.test(v) ? v : '/');
const Frame = ({ children }: { children: React.ReactNode }) => {
  const { t } = useI18n(), { logo } = useBrand();
  return <div className="flex min-h-screen flex-col items-center bg-navy p-4"><div className="on-dark flex w-full max-w-md justify-end"><LanguageSelect dark /></div>
    <main className="my-auto w-full max-w-md rounded-lg bg-surface p-6"><p className="mb-2 text-xl font-bold text-navy">{logo ? <BrandMark src={logoUrl(logo)} dark={logo.dark} className={logo.dark ? '' : 'px-0!'} /> : 'CSD BR'}</p><h1 className="mb-1">{t('app.name')}</h1>{children}</main></div>;
};
export function LoginPage() {
  const { t } = useI18n(), { me, loading, refresh } = useSession(), [q] = useSearchParams(), back = inside(q.get('returnTo')), error = q.get('erro');
  const [opt, setOpt] = useState<{ sso: boolean; root: boolean } | null>(null), [failed, setFailed] = useState<ApiError | null>(null), [f, setF] = useState({ username: '', password: '', code: '' }), [askCode, setAskCode] = useState(false);
  useEffect(() => { api.get<{ sso: boolean; root: boolean }>('/auth/options').then(setOpt, (e: ApiError) => setFailed(e)); if (q.get('saiu')) clearDrafts(); }, [q]);
  if (me && !loading) return <Navigate replace to={back} />;
  const send = async (e: FormEvent) => {
    e.preventDefault(); setFailed(null);
    try { await api.post('/auth/root/login', { username: f.username, password: f.password, ...(f.code ? { code: f.code } : {}) }); await refresh(); } catch (x) { const err = x as ApiError; if (err.code === 'CODE_REQUIRED') setAskCode(true); setFailed(err); }
  };
  return (
    <Frame>
      <p className="mb-4 text-muted">{t('login.intro')}</p>
      <div className="flex flex-col gap-4">
        {error && <Note tone="error" role="alert">{errorText(t, new ApiError(error, 0))}</Note>}{q.get('saiu') && <Note tone="ok" role="status">{t('login.out')}</Note>}
        {!opt && !failed && <Loading />}
        {opt?.sso && <a href={`/api/auth/login?returnTo=${encodeURIComponent(back)}`} className="inline-flex min-h-11 items-center justify-center rounded-md bg-navy px-4 font-bold text-white no-underline hover:bg-navy-2">{t('login.sso')}</a>}
        {opt && !opt.sso && <Note>{t('login.noSso')}</Note>}
        {opt?.root ? (
          <form onSubmit={(e) => void send(e)} className="flex flex-col gap-3 border-t border-line pt-4"><h2>{t('login.root')}</h2><ErrorNote error={failed} />
            <Field label={t('login.user')}>{(p) => <Text {...p} autoComplete="username" value={f.username} onChange={(username) => setF({ ...f, username })} max={100} />}</Field>
            <Field label={t('login.password')}>{(p) => <Text {...p} type="password" autoComplete="current-password" value={f.password} onChange={(password) => setF({ ...f, password })} max={200} />}</Field>
            {askCode && <Field label={t('login.code')}>{(p) => <Text {...p} inputMode="numeric" autoComplete="one-time-code" value={f.code} onChange={(code) => setF({ ...f, code })} max={6} />}</Field>}
            <Btn type="submit" kind={opt.sso ? 'secondary' : 'primary'}>{t('login.enter')}</Btn></form>
        ) : <ErrorNote error={failed} />}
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
    <Frame>{stage === 'PASSWORD' ? (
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
