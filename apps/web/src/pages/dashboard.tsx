import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { query } from '../lib/api.js';
import { useLoad } from '../lib/hooks.js';
import { useI18n } from '../lib/i18n.js';
import { useMe } from '../lib/session.js';
import { Chip, Loaded, Page } from '../ui/data.js';

interface Rank { id: number; name: string; count: number }
interface Summary { requests: { open: number; due: number; alertDays: number } | null; inventory: { total: number; pending: number; transfer: number; sensitive: number; legitimateInterest: number; legitimateInterestId: number | null } | null; dpia: { high: number; pending: number; analysis: number; acceptance: number; acceptanceDue: number; withoutDpia: number | null } | null; rankings: { personalData: Rank[]; systems: Rank[] } | null }
function Tile({ to, value, label, tone = 'off' }: { to: string; value: ReactNode; label: string; tone?: 'off' | 'warn' | 'bad' }) {
  const { t } = useI18n();
  return <Link to={to} className="card group flex flex-col items-start gap-2 text-ink no-underline hover:border-brand"><span className={`text-4xl font-bold leading-none ${tone === 'bad' ? 'text-red' : ''}`}>{value}</span><Chip tone={tone}>{label}</Chip><span className="mt-auto pt-1 text-link underline underline-offset-2 group-hover:no-underline">{t('dashboard.view')}</span></Link>;
}
const Block = ({ title, children }: { title: string; children: ReactNode }) => <section className="flex flex-col gap-2"><h2>{title}</h2><div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{children}</div></section>;
export function DashboardPage() {
  const { t } = useI18n(), me = useMe(), load = useLoad<Summary>('/dashboard');
  const ranking = (title: string, list: Rank[], dimension: string) => (
    <section className="card"><h2 className="mb-3">{title}</h2>{list.length ? <ol className="flex flex-col gap-1">{list.map((r) => <li key={r.id}><Link to={`/consulta${query({ dimension, itemId: r.id })}`} className="block min-h-11 rounded-md px-1 py-1.5 text-ink no-underline hover:bg-canvas"><span className="flex justify-between gap-3"><span className="min-w-0 break-words">{r.name}</span><b>{r.count}</b></span><span aria-hidden className="mt-1 block h-1.5 rounded bg-line"><span className="block h-full rounded bg-brand" style={{ width: `${(r.count / list[0]!.count) * 100}%` }} /></span></Link></li>)}</ol> : <p className="text-muted">{t('dashboard.noRanking')}</p>}</section>
  );
  return (
    <Page title={t('module.dashboard')} intro={t('dashboard.hello', { name: me.name })}><Loaded load={load}>{(d) => <>
      {d.requests && <Block title={t('module.requests')}><Tile to="/titulares" value={d.requests.open} label={t('dashboard.open')} /><Tile to="/titulares?due=1" value={d.requests.due} label={t('dashboard.due', { days: d.requests.alertDays })} tone={d.requests.due > 0 ? 'bad' : 'off'} /></Block>}
      {d.inventory && <Block title={t('module.inventory')}><Tile to="/inventario?status=pending" value={<>{d.inventory.pending} <span className="text-base font-normal text-muted">{t('dashboard.of', { n: d.inventory.total })}</span></>} label={t('dashboard.review')} tone={d.inventory.pending > 0 ? 'warn' : 'off'} /><Tile to="/inventario?status=transfer" value={d.inventory.transfer} label={t('dashboard.transfer')} tone={d.inventory.transfer > 0 ? 'warn' : 'off'} /><Tile to="/consulta?dimension=sensitiveData" value={d.inventory.sensitive} label={t('dashboard.sensitive')} /><Tile to={`/consulta${query({ dimension: 'legalBases', itemId: d.inventory.legitimateInterestId })}`} value={d.inventory.legitimateInterest} label={t('dashboard.legitimate')} /></Block>}
      {d.dpia && <Block title={t('module.dpia')}><Tile to="/dpias?highResidual=1" value={d.dpia.high} label={t('dashboard.high')} tone={d.dpia.high > 0 ? 'bad' : 'off'} /><Tile to="/dpias?status=PENDING" value={d.dpia.pending} label={t('dashboard.approval')} tone={d.dpia.pending > 0 ? 'warn' : 'off'} /><Tile to="/dpias?status=RISK_ANALYSIS" value={d.dpia.analysis} label={t('dashboard.riskAnalysis')} tone={d.dpia.analysis > 0 ? 'warn' : 'off'} /><Tile to="/dpias?status=RISK_ACCEPTANCE" value={d.dpia.acceptance} label={t('dashboard.riskAcceptance')} tone={d.dpia.acceptance > 0 ? 'warn' : 'off'} /><Tile to="/dpias?status=ACCEPTANCE_DUE" value={d.dpia.acceptanceDue} label={t('dashboard.acceptanceDue')} tone={d.dpia.acceptanceDue > 0 ? 'bad' : 'off'} />{d.dpia.withoutDpia !== null && <Tile to="/inventario?status=noDpia" value={d.dpia.withoutDpia} label={t('dashboard.withoutDpia')} tone={d.dpia.withoutDpia > 0 ? 'warn' : 'off'} />}</Block>}
      {d.rankings && <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">{ranking(t('dashboard.topData'), d.rankings.personalData, 'personalData')}{ranking(t('dashboard.topSystems'), d.rankings.systems, 'systems')}</div>}
    </>}</Loaded></Page>
  );
}
