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
    <main className="mx-auto w-full max-w-[448px] px-4 pb-8 pt-8 sm:pt-12">{logo && <p className="mb-6"><BrandMark src={logoUrl(logo)} dark={logo.dark} className={logo.dark ? '' : 'px-0!'} /></p>}<h1 className="mb-4 text-3xl">{title}</h1><div className="rounded-xl border border-line bg-surface p-5">{children}</div></main></div>;
};
const Microsoft = () => <svg aria-hidden viewBox="0 0 21 21" className="size-5 shrink-0"><path fill="#f25022" d="M0 0h10v10H0z" /><path fill="#7fba00" d="M11 0h10v10H11z" /><path fill="#00a4ef" d="M0 11h10v10H0z" /><path fill="#ffb900" d="M11 11h10v10H11z" /></svg>;
interface Options { sso: boolean; root: boolean }
export function LoginPage() {
  const { t } = useI18n(), { me, loading, refresh } = useSession(), [q] = useSearchParams(), back = inside(q.get('returnTo')), error = q.get('erro');
  const [opt, setOpt] = useState<Options | null>(null), [failed, setFailed] = useState<ApiError | null>(null), [f, setF] = useState({ username: '', password: '' });
  useEffect(() => { api.get<Options>('/auth/options').then(setOpt, (e: ApiError) => setFailed(e)); if (q.get('saiu')) clearDrafts(); }, [q]);
  if (me && !loading) return <Navigate replace to={back} />;
  const send = async (e: FormEvent) => {
    e.preventDefault(); setFailed(null);
    try { await api.post('/auth/root/login', f); await refresh(); } catch (x) { setFailed(x as ApiError); }
  };
  const form = (
    <form onSubmit={(e) => void send(e)} className="flex flex-col gap-4"><ErrorNote error={failed} />
      <Field label={t('login.user')}>{(p) => <Text {...p} autoComplete="username" value={f.username} onChange={(username) => setF({ ...f, username })} max={100} />}</Field>
      <Field label={t('login.password')}>{(p) => <Text {...p} type="password" autoComplete="current-password" value={f.password} onChange={(password) => setF({ ...f, password })} max={200} />}</Field>
      <Btn type="submit" kind="primary" className="w-full">{t('login.enter')}</Btn></form>
  );
  return (
    <Frame title={t('login.enter')}>
      <div className="flex flex-col gap-4">
        {error && <Note tone="error" role="alert">{errorText(t, new ApiError(error, 0))}</Note>}{q.get('saiu') && <Note tone="ok" role="status">{t('login.out')}</Note>}
        {!opt && !failed && <Loading />}
        {opt && !opt.sso && <Note>{t('login.noSso')}</Note>}
        {opt?.root ? form : <ErrorNote error={failed} />}
        {opt?.root && opt.sso && <p className="flex items-center gap-4 text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">{t('login.or')}</p>}
        {opt?.sso && <a href={`/api/auth/login?returnTo=${encodeURIComponent(back)}`} className="flex min-h-11 items-center justify-center gap-3 rounded-md border border-field bg-white px-4 font-bold text-ink no-underline hover:bg-canvas"><Microsoft />{t('login.sso')}</a>}
      </div>
    </Frame>
  );
}
/** Primeiro acesso da root: troca de senha, sem opção de pular. */
export function RootSetupPage() {
  const { t } = useI18n(), { refresh } = useSession(), { run, busy, error } = useAction(), [p1, setP1] = useState(''), [p2, setP2] = useState(''), differ = p2 !== '' && p1 !== p2;
  useEffect(() => { const ask = (e: BeforeUnloadEvent) => e.preventDefault(); window.addEventListener('beforeunload', ask); return () => window.removeEventListener('beforeunload', ask); }, []);
  const save = (e: FormEvent) => { e.preventDefault(); if (p1 && p1 === p2) void run(async () => { await api.post('/auth/root/password', { password: p1 }); await refresh(); }); };
  return (
    <Frame title={t('root.passwordTitle')}>
      <form onSubmit={save} className="flex flex-col gap-4"><p>{t('root.passwordIntro')}</p><ErrorNote error={error} />
        <Field label={t('root.newPassword')} hint={t('root.passwordRule')}>{(p) => <Text {...p} type="password" autoComplete="new-password" value={p1} onChange={setP1} max={200} />}</Field>
        <Field label={t('root.repeatPassword')} error={differ ? t('root.passwordDiffer') : undefined}>{(p) => <Text {...p} type="password" autoComplete="new-password" value={p2} onChange={setP2} max={200} />}</Field>
        <Note>{t('root.vault')}</Note><Btn type="submit" kind="primary" disabled={busy || !p1 || p1 !== p2}>{t('root.savePassword')}</Btn></form>
    </Frame>
  );
}
