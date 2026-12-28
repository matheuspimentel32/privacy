import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { query } from '../lib/api.js';
import { useLoad } from '../lib/hooks.js';
import { useI18n } from '../lib/i18n.js';
import { Loaded, Page } from '../ui/data.js';

interface Rank { id: number; name: string; count: number }
interface Summary { requests: { open: number; due: number; alertDays: number } | null; inventory: { total: number; pending: number; sensitive: number; legitimateInterest: number; legitimateInterestId: number | null } | null; dpia: { high: number; pending: number } | null; rankings: { personalData: Rank[]; systems: Rank[] } | null }
function Tile({ to, value, label, alert }: { to: string; value: ReactNode; label: string; alert?: boolean }) {
  return <Link to={to} className={`flex min-h-28 flex-col rounded-lg border border-t-4 border-line bg-surface p-4 text-ink no-underline hover:border-link ${alert ? 'border-t-red' : 'border-t-navy'}`}><span className={`text-3xl font-bold ${alert ? 'text-red' : 'text-navy'}`}>{value}</span><span className="mt-1">{label}</span></Link>;
}
const Block = ({ title, children }: { title: string; children: ReactNode }) => <section className="flex flex-col gap-2"><h2>{title}</h2><div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{children}</div></section>;
export function DashboardPage() {
  const { t } = useI18n(), load = useLoad<Summary>('/dashboard');
  const ranking = (title: string, list: Rank[], dimension: string) => (
    <section className="card"><h2 className="mb-3">{title}</h2>{list.length ? <ol className="flex flex-col gap-1">{list.map((r) => <li key={r.id}><Link to={`/consulta${query({ dimension, itemId: r.id })}`} className="block min-h-11 rounded-md px-1 py-1.5 text-ink no-underline hover:bg-canvas"><span className="flex justify-between gap-3"><span className="min-w-0 break-words">{r.name}</span><b>{r.count}</b></span><span aria-hidden className="mt-1 block h-1.5 rounded bg-line"><span className="block h-full rounded bg-blue" style={{ width: `${(r.count / list[0]!.count) * 100}%` }} /></span></Link></li>)}</ol> : <p className="text-muted">{t('dashboard.noRanking')}</p>}</section>
  );
  return (
    <Page title={t('module.dashboard')} intro={t('dashboard.intro')}><Loaded load={load}>{(d) => <>
      {d.requests && <Block title={t('module.requests')}><Tile to="/titulares" value={d.requests.open} label={t('dashboard.open')} /><Tile to="/titulares?due=1" value={d.requests.due} label={t('dashboard.due', { days: d.requests.alertDays })} alert={d.requests.due > 0} /></Block>}
      {d.inventory && <Block title={t('module.inventory')}><Tile to="/inventario?status=pending" value={<>{d.inventory.pending} <span className="text-base font-normal text-muted">{t('dashboard.of', { n: d.inventory.total })}</span></>} label={t('dashboard.review')} /><Tile to="/consulta?dimension=sensitiveData" value={d.inventory.sensitive} label={t('dashboard.sensitive')} /><Tile to={`/consulta${query({ dimension: 'legalBases', itemId: d.inventory.legitimateInterestId })}`} value={d.inventory.legitimateInterest} label={t('dashboard.legitimate')} /></Block>}
      {d.dpia && <Block title={t('module.dpia')}><Tile to="/dpias?highResidual=1" value={d.dpia.high} label={t('dashboard.high')} alert={d.dpia.high > 0} /><Tile to="/dpias?status=PENDING" value={d.dpia.pending} label={t('dashboard.approval')} /></Block>}
      {d.rankings && <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">{ranking(t('dashboard.topData'), d.rankings.personalData, 'personalData')}{ranking(t('dashboard.topSystems'), d.rankings.systems, 'systems')}</div>}
    </>}</Loaded></Page>
  );
}
