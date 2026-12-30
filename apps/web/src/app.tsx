import { type ComponentType, useEffect, useRef, useState } from 'react';
import { Bell, Database, LayoutDashboard, LogOut, Menu, Search, Settings, ShieldCheck, TriangleAlert, UserRound, Users, X } from 'lucide-react';
import { createBrowserRouter, Link, Navigate, NavLink, Outlet, useLocation, useRouteError } from 'react-router';
import type { ModuleKey } from '@csd/shared';
import { api, ApiError } from './lib/api.js';
import { BrandProvider } from './lib/brand.js';
import { clearDrafts } from './lib/hooks.js';
import { useI18n } from './lib/i18n.js';
import { SessionProvider, useMe, useSession } from './lib/session.js';
import { AuthenticationPage } from './pages/admin/authentication.js';
import { AuditPage } from './pages/admin/audit.js';
import { BrandPage } from './pages/admin/brand.js';
import { BackupPage } from './pages/admin/backup.js';
import { AdminHome } from './pages/admin/home.js';
import { adminGroups } from './pages/admin/menu.js';
import { ListPage, RecordsPage } from './pages/admin/records.js';
import { NotificationSettingsPage, SecurityPage } from './pages/admin/security.js';
import { SettingsPage } from './pages/admin/settings.js';
import { DashboardPage } from './pages/dashboard.js';
import { DpiaDetailPage } from './pages/dpia-detail.js';
import { DpiaFormPage, NewDpiaPage } from './pages/dpia-form.js';
import { DpiaListPage } from './pages/dpia-list.js';
import { ActivityPage, ActivityFormPage } from './pages/activity.js';
import { ImportPage, InventoryPage } from './pages/inventory.js';
import { DossierCheckPage } from './pages/dossier.js';
import { LoginPage, RootSetupPage } from './pages/login.js';
import { LookupPage } from './pages/lookup.js';
import { AccessPage, NoticesPage } from './pages/personal.js';
import { RequestDetailPage, RequestFormPage, RequestListPage } from './pages/requests.js';
import { TopBar } from './ui/bar.js';
import { Loading, NotFound } from './ui/data.js';
import { ErrorNote, FeedbackProvider, Note } from './ui/feedback.js';
import { Btn } from './ui/form.js';

const MENU: { to: string; module: ModuleKey; icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }> }[] = [
  { to: '/', module: 'dashboard', icon: LayoutDashboard }, { to: '/inventario', module: 'inventory', icon: Database }, { to: '/consulta', module: 'lookup', icon: Search },
  { to: '/dpias', module: 'dpia', icon: ShieldCheck }, { to: '/titulares', module: 'requests', icon: Users }, { to: '/administracao', module: 'admin', icon: Settings },
];
function Shell() {
  const me = useMe(), { t } = useI18n(), { counters, refreshCounters } = useSession(), loc = useLocation(), [open, setOpen] = useState(false), [slim, setSlim] = useState(() => localStorage.getItem('csd.menu') === 'slim'), main = useRef<HTMLElement>(null), closer = useRef<HTMLButtonElement>(null), opener = useRef<HTMLButtonElement>(null);
  const sees = (m: ModuleKey) => me.levels[m] > 0 || (m === 'admin' && me.levels.audit > 0), [path, setPath] = useState(loc.pathname);
  if (path !== loc.pathname) { setPath(loc.pathname); setOpen(false); }
  useEffect(() => { refreshCounters(); main.current?.focus(); window.scrollTo(0, 0); }, [loc.pathname, refreshCounters]);
  useEffect(() => { if (open) closer.current?.focus(); }, [open]);
  const exit = async () => { clearDrafts(); const r = await api.post<{ redirect: string }>('/auth/logout').catch(() => ({ redirect: '/entrar' })); location.assign(r.redirect); };
  // O rótulo de classificação não aparece no Inventário, por decisão registrada na especificação (seção 18).
  const toggle = () => { localStorage.setItem('csd.menu', slim ? 'wide' : 'slim'); setSlim(!slim); }, close = () => { setOpen(false); opener.current?.focus(); };
  const item = ({ isActive }: { isActive: boolean }) => `flex min-h-11 items-center gap-3 border-l-4 px-4 py-2 text-ink no-underline ${isActive ? 'border-green bg-blue-soft font-bold' : 'border-transparent hover:bg-canvas'}`, hide = slim ? 'lg:sr-only' : '';
  return (
    <div className="min-h-screen">
      <a href="#conteudo" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-white focus:p-3">{t('ui.skip')}</a>
      <TopBar home badge={me.environment !== 'PRD' && <span className="rounded-md bg-amber-soft px-1 py-0.5 text-xs font-bold text-amber sm:px-2 sm:text-sm">{me.environment}</span>}
        before={<><button ref={opener} type="button" aria-label={t('ui.openMenu')} aria-expanded={open} onClick={() => setOpen(true)} className="grid size-11 shrink-0 place-items-center rounded-md hover:bg-bar-2 lg:hidden"><Menu aria-hidden /></button>
          <button type="button" aria-label={t(slim ? 'ui.expandMenu' : 'ui.collapseMenu')} onClick={toggle} className="hidden size-11 shrink-0 place-items-center rounded-md hover:bg-bar-2 lg:grid"><Menu aria-hidden /></button></>}>
        <Link to="/avisos" aria-label={t('ui.notices', { n: counters.notices })} className="relative grid size-11 place-items-center rounded-md text-white hover:bg-bar-2"><Bell aria-hidden className="size-5" />{counters.notices > 0 && <span aria-hidden className="absolute right-0.5 top-0.5 min-w-5 rounded-full bg-green px-1 text-center text-xs font-bold text-ink">{counters.notices > 99 ? '99+' : counters.notices}</span>}</Link>
      </TopBar>
      {me.kind === 'root' && <div className="flex items-center gap-2 border-b border-amber bg-amber-soft px-4 py-2 font-bold text-amber"><TriangleAlert aria-hidden className="size-5 shrink-0" />{t('root.banner')}</div>}
      <div className="lg:flex">
        {open && <div aria-hidden className="fixed inset-0 z-40 bg-ink/60 lg:hidden" onClick={close} />}
        <aside onKeyDown={(e) => { if (open && e.key === 'Escape') close(); }} className={`fixed inset-y-0 left-0 z-50 flex w-60 shrink-0 flex-col border-r border-line bg-surface transition-[translate,visibility] duration-200 lg:visible lg:sticky lg:top-[60px] lg:z-10 lg:h-[calc(100vh-60px)] lg:translate-x-0 ${open ? '' : 'invisible -translate-x-full'} ${slim ? 'lg:w-16' : ''}`}>
          <div className="flex justify-end p-2 lg:hidden"><button ref={closer} type="button" aria-label={t('ui.closeMenu')} onClick={close} className="grid size-11 place-items-center rounded-md hover:bg-canvas"><X aria-hidden /></button></div>
          <nav aria-label={t('ui.menu')} className="flex-1 overflow-y-auto lg:pt-3"><ul className="flex flex-col gap-0.5">{MENU.filter((x) => sees(x.module)).map(({ to, module, icon: Icon }) => (
            <li key={to}><NavLink to={to} end={to === '/' || module === 'admin'} title={slim ? t(`module.${module}`) : undefined} className={item}><Icon aria-hidden className="size-5 shrink-0 text-muted" /><span className={hide}>{t(`module.${module}`)}</span>
              {module === 'requests' && counters.requests > 0 && <span className={`ml-auto rounded-full bg-green px-2 text-sm font-bold text-ink ${slim ? 'lg:hidden' : ''}`}>{counters.requests}<span className="sr-only"> {t('ui.openRequests')}</span></span>}</NavLink>
              {module === 'admin' && loc.pathname.startsWith(to) && <div className={`pb-2 ${slim ? 'lg:hidden' : ''}`}>{adminGroups(me.levels).map((g) => <div key={g.key}><p id={`grupo-${g.key}`} className="px-4 pb-1 pt-3 text-xs font-bold uppercase tracking-wide text-muted">{t(`admin.group.${g.key}`)}</p><ul aria-labelledby={`grupo-${g.key}`}>{g.items.map((x) => <li key={x.key}><NavLink to={x.to} className={item}>{t(`admin.${x.key}`)}</NavLink></li>)}</ul></div>)}</div>}</li>
          ))}<li><NavLink to="/meu-acesso" title={slim ? t('access.title') : undefined} className={item}><UserRound aria-hidden className="size-5 shrink-0 text-muted" /><span className={hide}>{t('access.title')}</span></NavLink></li></ul></nav>
          <div className="border-t border-line py-2"><p className={`break-words px-4 pt-1 font-bold ${hide}`}>{me.name}</p>
            <button type="button" onClick={() => void exit()} className="flex min-h-11 w-full items-center gap-3 border-l-4 border-transparent px-4 text-left text-link hover:bg-canvas"><LogOut aria-hidden className="size-5 shrink-0" /><span className={slim ? 'lg:sr-only' : 'underline underline-offset-2'}>{t('ui.logout')}</span></button></div>
        </aside>
        <main id="conteudo" ref={main} tabIndex={-1} className="min-w-0 flex-1 p-4 sm:p-6">{new URLSearchParams(loc.search).get('erro') === 'REAUTH_FAILED' && <div className="mb-4"><Note tone="error" role="alert">{t('error.REAUTH_FAILED')}</Note></div>}<Outlet /></main>
      </div>
    </div>
  );
}
function Home() {
  const { levels } = useMe();
  if (levels.dashboard) return <DashboardPage />;
  const first = MENU.find((m) => m.module !== 'dashboard' && (levels[m.module] || (m.module === 'admin' && levels.audit)));
  return <Navigate replace to={first?.to ?? '/meu-acesso'} />;
}
function Gate() {
  const { me, loading, failed, refresh } = useSession(), { t } = useI18n(), loc = useLocation();
  if (loading) return <Loading />;
  if (failed) return <div className="mx-auto max-w-xl p-6"><ErrorNote error={failed} /><Btn className="mt-3" onClick={() => void refresh()}>{t('ui.retry')}</Btn></div>;
  if (!me) return <Navigate replace to={`/entrar${loc.pathname === '/' ? '' : `?returnTo=${encodeURIComponent(loc.pathname + loc.search)}`}`} />;
  if (me.stage !== 'READY') return <RootSetupPage />;
  return <Shell />;
}
function Crash() { const e = useRouteError(), { t } = useI18n(); return <div className="mx-auto max-w-xl p-6"><Note tone="error" role="alert">{t('error.INTERNAL', { code: e instanceof ApiError ? e.requestId : '—' })}</Note></div>; }
/** Só para não abrir a página: o servidor recusa por conta própria. */
const Need = ({ m, level = 1, children }: { m: ModuleKey; level?: 1 | 2; children: React.ReactNode }) => (useMe().levels[m] >= level ? children : <NotFound />);
const Root = () => <SessionProvider><BrandProvider><FeedbackProvider><Outlet /></FeedbackProvider></BrandProvider></SessionProvider>;
const page = (path: string, m: ModuleKey, el: React.ReactNode, level: 1 | 2 = 1) => ({ path, element: <Need m={m} level={level}>{el}</Need> });

export const router = createBrowserRouter([{
  element: <Root />, errorElement: <Crash />, children: [
    { path: '/entrar', element: <LoginPage /> },
    { element: <Gate />, children: [
      { path: '/', element: <Home /> }, { path: '/avisos', element: <NoticesPage /> }, { path: '/meu-acesso', element: <AccessPage /> },
      page('/inventario', 'inventory', <InventoryPage />), page('/inventario/nova', 'inventory', <ActivityFormPage key="nova" />, 2), page('/inventario/importar', 'inventory', <ImportPage />, 2), page('/inventario/:id', 'inventory', <ActivityPage />), page('/inventario/:id/editar', 'inventory', <ActivityFormPage key="editar" />, 2),
      page('/inventario/conferir-dossie', 'inventory', <DossierCheckPage />),
      page('/consulta', 'lookup', <LookupPage />),
      page('/dpias', 'dpia', <DpiaListPage />), page('/dpias/novo', 'dpia', <NewDpiaPage />, 2), page('/dpias/:id', 'dpia', <DpiaDetailPage />), page('/dpias/:id/editar', 'dpia', <DpiaFormPage />, 2),
      page('/titulares', 'requests', <RequestListPage />), page('/titulares/nova', 'requests', <RequestFormPage />, 2), page('/titulares/:id', 'requests', <RequestDetailPage />),
      { path: '/administracao', element: <AdminHome /> }, page('/administracao/cadastros', 'admin', <RecordsPage />), page('/administracao/cadastros/:key', 'admin', <ListPage />), page('/administracao/configuracoes', 'admin', <SettingsPage />), page('/administracao/autenticacao', 'admin', <AuthenticationPage />),
      page('/administracao/seguranca', 'admin', <SecurityPage />), page('/administracao/notificacoes', 'admin', <NotificationSettingsPage />), page('/administracao/identidade', 'admin', <BrandPage />), page('/administracao/copia', 'admin', <BackupPage />), page('/administracao/trilha', 'audit', <AuditPage />),
      { path: '*', element: <NotFound /> },
    ] },
  ],
}]);
