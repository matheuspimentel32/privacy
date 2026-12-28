import { Link } from 'react-router';
import { useI18n } from '../../lib/i18n.js';
import { useMe } from '../../lib/session.js';
import { NotFound, Page } from '../../ui/data.js';
import { adminGroups } from './menu.js';

export function AdminHome() {
  const { t } = useI18n(), groups = adminGroups(useMe().levels);
  if (!groups.length) return <NotFound />;
  return (
    <Page title={t('module.admin')} intro={t('admin.intro')}>{groups.map((g) => (
      <section key={g.key} className="flex flex-col gap-2"><h2>{t(`admin.group.${g.key}`)}</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{g.items.map(({ key, to, icon: Icon }) => <Link key={key} to={to} className="card flex gap-3 text-ink no-underline hover:border-brand"><Icon aria-hidden className="mt-1 size-6 shrink-0 text-brand" /><span><b className="block text-lg text-link">{t(`admin.${key}`)}</b>{t(`admin.${key}Text`)}</span></Link>)}</div></section>
    ))}</Page>
  );
}
