import type { ComponentType } from 'react';
import { Archive, Bell, Image, KeyRound, ListChecks, ScrollText, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { Link } from 'react-router';
import { useI18n } from '../../lib/i18n.js';
import { useMe } from '../../lib/session.js';
import { NotFound, Page } from '../../ui/data.js';

const CARDS = [
  ['records', 'cadastros', ListChecks], ['settings', 'configuracoes', SlidersHorizontal], ['authentication', 'autenticacao', KeyRound], ['security', 'seguranca', ShieldCheck],
  ['notifications', 'notificacoes', Bell], ['brand', 'identidade', Image], ['backup', 'copia', Archive], ['audit', 'trilha', ScrollText],
] as const satisfies readonly (readonly [string, string, ComponentType<{ className?: string; 'aria-hidden'?: boolean }>])[];
export function AdminHome() {
  const { t } = useI18n(), { levels } = useMe(), list = CARDS.filter(([k]) => (k === 'audit' ? levels.audit : levels.admin) > 0);
  if (!list.length) return <NotFound />;
  return <Page title={t('module.admin')} intro={t('admin.intro')}><div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{list.map(([k, path, Icon]) => <Link key={k} to={`/administracao/${path}`} className="card flex gap-3 text-ink no-underline hover:border-link"><Icon aria-hidden className="mt-1 size-6 shrink-0 text-navy" /><span><b className="block text-lg text-navy">{t(`admin.${k}`)}</b>{t(`admin.${k}Text`)}</span></Link>)}</div></Page>;
}
