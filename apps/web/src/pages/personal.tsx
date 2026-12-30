import { Link, useNavigate } from 'react-router';
import { CAPABILITIES, isMessageKey, MODULES } from '@csd/shared';
import { api } from '../lib/api.js';
import { useLoad } from '../lib/hooks.js';
import { useI18n } from '../lib/i18n.js';
import { useMe, useSession } from '../lib/session.js';
import { Empty, Facts, Loaded, Page, Table } from '../ui/data.js';
import { ErrorNote, useAction } from '../ui/feedback.js';
import { Btn } from '../ui/form.js';

interface Notice { key: string; type: string; variant: string; path: string; params: Record<string, string | number>; read: boolean }
export function NoticesPage() {
  const { t, time } = useI18n(), load = useLoad<Notice[]>('/notifications'), { refreshCounters } = useSession(), { run, busy, error } = useAction(), go = useNavigate();
  const text = (n: Notice) => { const k = `notice.${n.type}${n.variant ? `.${n.variant}` : ''}`; return isMessageKey(k) ? t(k, { ...n.params, ...(n.params.at ? { at: time(String(n.params.at)) } : {}) }) : ''; };
  const read = (keys: string[]) => run(async () => { await api.post('/notifications/read', { keys }); load.reload(); refreshCounters(); });
  const unread = (load.data ?? []).filter((n) => !n.read).map((n) => n.key).slice(0, 200);
  return (
    <Page title={t('notices.title')} actions={unread.length > 0 && <Btn disabled={busy} onClick={() => void read(unread)}>{t('notices.readAll')}</Btn>}><ErrorNote error={error} />
      <Loaded load={load}>{(l) => (l.length ? <ul className="flex flex-col gap-2">{l.map((n) => <li key={n.key} className={`card flex flex-wrap items-center gap-3 p-3! ${n.read ? '' : 'border-l-4 border-l-brand'}`}><Link to={n.path} onClick={(e) => { if (!n.read) { e.preventDefault(); void read([n.key]).then(() => go(n.path)); } }} className="min-w-0 flex-1 break-words py-2">{!n.read && <span className="sr-only">{t('notices.unread')} </span>}{text(n)}</Link>{!n.read && <Btn kind="link" onClick={() => void read([n.key])}>{t('notices.read')}</Btn>}</li>)}</ul> : <Empty>{t('notices.empty')}</Empty>)}</Loaded>
    </Page>
  );
}
export function AccessPage() {
  const me = useMe(), { t } = useI18n(), caps = CAPABILITIES.filter((c) => me.caps[c]).map((c) => t(`cap.${c}`)).join(', ');
  return (
    <Page title={t('access.title')} intro={t('access.intro')}>
      <div className="card"><Facts items={[[t('access.name'), me.name], [t('access.roles'), me.roles.join(', ')], [t('access.departments'), me.departments.map((d) => d.name).join(', ') || t(me.allDepartments ? 'access.all' : 'access.none')], [t('access.caps'), caps || t('access.noCaps')]]} /></div>
      <Table label={t('access.permissions')}><thead><tr><th>{t('access.module')}</th><th>{t('access.level')}</th></tr></thead><tbody>{MODULES.map((m) => <tr key={m}><td>{t(`module.${m}`)}</td><td>{t(`level.${me.levels[m]}`)}</td></tr>)}</tbody></Table>
      <p className="text-sm text-muted">{t(me.kind === 'root' ? 'access.root' : 'access.change')}</p>
    </Page>
  );
}
