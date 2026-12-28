import { type ComponentType, useEffect, useRef, useState } from 'react';
import { Bell, Database, LayoutDashboard, LogOut, Menu, PanelLeftClose, PanelLeftOpen, Search, Settings, ShieldCheck, UserRound, Users, X } from 'lucide-react';
import { createBrowserRouter, Link, Navigate, NavLink, Outlet, useLocation, useRouteError } from 'react-router';
import type { ModuleKey } from '@csd/shared';
import { api, ApiError } from './lib/api.js';
import { BrandMark, BrandProvider, logoUrl, useBrand } from './lib/brand.js';
import { clearDrafts } from './lib/hooks.js';
import { useI18n } from './lib/i18n.js';
import { SessionProvider, useMe, useSession } from './lib/session.js';
import { AuthenticationPage } from './pages/admin/authentication.js';
import { AuditPage } from './pages/admin/audit.js';
import { BrandPage } from './pages/admin/brand.js';
import { BackupPage } from './pages/admin/backup.js';
import { AdminHome } from './pages/admin/home.js';
import { ListPage, RecordsPage } from './pages/admin/records.js';
import { NotificationSettingsPage, SecurityPage } from './pages/admin/security.js';
import { SettingsPage } from './pages/admin/settings.js';
import { DashboardPage } from './pages/dashboard.js';
import { DpiaDetailPage } from './pages/dpia-detail.js';
import { DpiaFormPage } from './pages/dpia-form.js';
import { DpiaListPage } from './pages/dpia-list.js';
import { ActivityPage, ActivityFormPage } from './pages/activity.js';
import { ImportPage, InventoryPage } from './pages/inventory.js';
import { LoginPage, RootSetupPage } from './pages/login.js';
import { LookupPage } from './pages/lookup.js';
import { AccessPage, NoticesPage } from './pages/personal.js';
import { RequestDetailPage, RequestFormPage, RequestListPage } from './pages/requests.js';
import { Loading, NotFound } from './ui/data.js';
import { ErrorNote, FeedbackProvider, Note } from './ui/feedback.js';
import { Btn, Select } from './ui/form.js';

const MENU: { to: string; module: ModuleKey; icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }> }[] = [
  { to: '/', module: 'dashboard', icon: LayoutDashboard }, { to: '/inventario', module: 'inventory', icon: Database }, { to: '/consulta', module: 'lookup', icon: Search },
  { to: '/dpias', module: 'dpia', icon: ShieldCheck }, { to: '/titulares', module: 'requests', icon: Users }, { to: '/administracao', module: 'admin', icon: Settings },
];
export function LanguageSelect({ dark }: { dark?: boolean }) {
  const { locale, setLocale, t } = useI18n();
  return <Select aria-label={t('ui.language')} value={locale} onChange={(v) => v && setLocale(v)} options={[{ value: 'pt-BR', label: 'Português' }, { value: 'en-US', label: 'English' }]} className={`w-auto! ${dark ? 'border-white!' : ''}`} />;
}
function Shell() {
  const me = useMe(), { t } = useI18n(), { counters, refreshCounters } = useSession(), loc = useLocation(), { logo, symbol } = useBrand(), [open, setOpen] = useState(false), [slim, setSlim] = useState(() => localStorage.getItem('csd.menu') === 'slim'), main = useRef<HTMLElement>(null);
  const sees = (m: ModuleKey) => me.levels[m] > 0 || (m === 'admin' && me.levels.audit > 0), [path, setPath] = useState(loc.pathname);
  if (path !== loc.pathname) { setPath(loc.pathname); setOpen(false); }
  useEffect(() => { refreshCounters(); main.current?.focus(); window.scrollTo(0, 0); }, [loc.pathname, refreshCounters]);
  const exit = async () => { clearDrafts(); const r = await api.post<{ redirect: string }>('/auth/logout').catch(() => ({ redirect: '/entrar' })); location.assign(r.redirect); };
  // O rótulo de classificação não aparece no Inventário, por decisão registrada na especificação (seção 18).
  const label = !loc.pathname.startsWith('/inventario'), toggle = () => { localStorage.setItem('csd.menu', slim ? 'wide' : 'slim'); setSlim(!slim); };
  return (
    <div className="min-h-screen lg:flex">
      <a href="#conteudo" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-white focus:p-3">{t('ui.skip')}</a>
      {open && <div aria-hidden className="fixed inset-0 z-30 bg-navy/60 lg:hidden" onClick={() => setOpen(false)} />}
      <aside className={`on-dark fixed inset-y-0 left-0 z-40 w-60 flex-col bg-navy text-white lg:sticky lg:top-0 lg:flex lg:h-screen ${open ? 'flex' : 'hidden'} ${slim ? 'lg:w-16' : ''}`}>
        <div className="flex min-h-16 items-center justify-between px-4"><Link to="/" className="flex min-w-0 items-center gap-3 py-2 text-white no-underline">{symbol && <img src={logoUrl(symbol, 'symbol')} alt="" className={`h-8 w-8 shrink-0 object-contain ${symbol.dark ? '' : 'rounded bg-white p-0.5'}`} />}
          <span className="min-w-0"><span className={`block text-lg font-bold leading-tight ${slim ? 'lg:sr-only' : ''}`}>{logo && !symbol ? <BrandMark src={logoUrl(logo)} dark={logo.dark} className={logo.dark ? 'px-0!' : ''} /> : 'CSD BR'}</span><span className={`block text-sm ${slim ? 'lg:sr-only' : ''}`}>{t('app.name')}</span></span></Link>
          <button type="button" aria-label={t('ui.closeMenu')} onClick={() => setOpen(false)} className="grid size-11 place-items-center lg:hidden"><X aria-hidden /></button></div>
        <nav aria-label={t('ui.menu')} className="flex-1 overflow-y-auto"><ul>{MENU.filter((x) => sees(x.module)).map(({ to, module, icon: Icon }) => (
          <li key={to}><NavLink to={to} end={to === '/'} title={slim ? t(`module.${module}`) : undefined} className={({ isActive }) => `flex min-h-12 items-center gap-3 border-l-[3px] px-4 text-white no-underline hover:bg-navy-2 ${isActive ? 'border-green bg-navy-2 font-bold' : 'border-transparent'}`}><Icon aria-hidden className="size-5 shrink-0" /><span className={slim ? 'lg:sr-only' : ''}>{t(`module.${module}`)}</span>
            {module === 'requests' && counters.requests > 0 && <span className={`ml-auto rounded-full bg-green px-2 text-sm font-bold text-navy ${slim ? 'lg:hidden' : ''}`}>{counters.requests}<span className="sr-only"> {t('ui.openRequests')}</span></span>}</NavLink></li>
        ))}</ul></nav>
        <button type="button" onClick={toggle} className="hidden min-h-12 items-center gap-3 px-5 text-left hover:bg-navy-2 lg:flex">{slim ? <PanelLeftOpen aria-hidden className="size-5" /> : <PanelLeftClose aria-hidden className="size-5" />}<span className={slim ? 'sr-only' : ''}>{t(slim ? 'ui.expandMenu' : 'ui.collapseMenu')}</span></button>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex min-h-16 flex-wrap items-center gap-2 border-b border-line bg-surface px-3 py-2 sm:px-5">
          <button type="button" aria-label={t('ui.openMenu')} aria-expanded={open} onClick={() => setOpen(true)} className="grid size-11 place-items-center rounded-md hover:bg-canvas lg:hidden"><Menu aria-hidden /></button>
          {me.environment !== 'PRD' && <span className="rounded-md bg-amber-soft px-2 py-1 text-sm font-bold text-amber">{me.environment}</span>}
          {label && <span className="text-sm font-bold text-muted">{t('ui.classification')}</span>}
          <div className="ml-auto flex flex-wrap items-center gap-1"><LanguageSelect />
            <Link to="/avisos" aria-label={t('ui.notices', { n: counters.notices })} className="relative grid size-11 place-items-center rounded-md text-navy hover:bg-canvas"><Bell aria-hidden className="size-5" />{counters.notices > 0 && <span aria-hidden className="absolute right-0.5 top-0.5 min-w-5 rounded-full bg-red px-1 text-center text-xs font-bold text-white">{counters.notices > 99 ? '99+' : counters.notices}</span>}</Link>
            <Link to="/meu-acesso" className="flex min-h-11 max-w-56 items-center gap-2 rounded-md px-2 text-navy no-underline hover:bg-canvas"><UserRound aria-hidden className="size-5 shrink-0" /><span className="hidden truncate sm:inline">{me.name}</span><span className="sr-only">{t('access.title')}</span></Link>
            <button type="button" onClick={() => void exit()} aria-label={t('ui.logout')} className="grid size-11 place-items-center rounded-md hover:bg-canvas"><LogOut aria-hidden className="size-5" /></button></div>
        </header>
        {me.kind === 'root' && <div className="bg-red px-4 py-2 text-sm font-bold text-white">{t('root.banner')}</div>}
        <main id="conteudo" ref={main} tabIndex={-1} className="min-w-0 flex-1 p-3 outline-none sm:p-5"><Outlet /></main>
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
      page('/consulta', 'lookup', <LookupPage />),
      page('/dpias', 'dpia', <DpiaListPage />), page('/dpias/novo', 'dpia', <DpiaFormPage key="novo" />, 2), page('/dpias/:id', 'dpia', <DpiaDetailPage />), page('/dpias/:id/editar', 'dpia', <DpiaFormPage key="editar" />, 2),
      page('/titulares', 'requests', <RequestListPage />), page('/titulares/nova', 'requests', <RequestFormPage />, 2), page('/titulares/:id', 'requests', <RequestDetailPage />),
      { path: '/administracao', element: <AdminHome /> }, page('/administracao/cadastros', 'admin', <RecordsPage />), page('/administracao/cadastros/:key', 'admin', <ListPage />), page('/administracao/configuracoes', 'admin', <SettingsPage />), page('/administracao/autenticacao', 'admin', <AuthenticationPage />),
      page('/administracao/seguranca', 'admin', <SecurityPage />), page('/administracao/notificacoes', 'admin', <NotificationSettingsPage />), page('/administracao/identidade', 'admin', <BrandPage />), page('/administracao/copia', 'admin', <BackupPage />), page('/administracao/trilha', 'audit', <AuditPage />),
      { path: '*', element: <NotFound /> },
    ] },
  ],
}]);
