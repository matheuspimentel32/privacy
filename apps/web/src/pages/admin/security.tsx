import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { CAPABILITIES, DECISION_MODULE, DECISIONS, maxLevel, MODULES, type ModuleKey, type RoleInput } from '@csd/shared';
import { api, query } from '../../lib/api.js';
import { useDebounced, useDraft, useLoad } from '../../lib/hooks.js';
import { useI18n } from '../../lib/i18n.js';
import { Chip, Empty, Loaded, Page, Pager, Table, Tabs } from '../../ui/data.js';
import { Dialog, ErrorNote, issueOf, Note, useAction, useFeedback } from '../../ui/feedback.js';
import { Btn, Check, Field, NumberInput, Select, Text } from '../../ui/form.js';
import { back, ParamForm, ReauthBar, useCanEdit } from './common.js';
import { MailSection } from './mail.js';
import { SiemTab } from './siem.js';

interface Role extends RoleInput { id: number; key: string | null; version: number; groups: number; own: boolean }
interface Group { objectId: string; name: string; roleId: number | null; roleName: string | null; departmentId: number | null; departmentName: string | null; own: boolean }
interface User { id: number; name: string | null; email: string | null; active: boolean; lastLoginAt: string | null; version: number; own: boolean }
const TABS = ['roles', 'groups', 'users', 'session', 'siem'] as const;

export function SecurityPage() {
  const { t } = useI18n(), [sp, setSp] = useSearchParams(), tab = TABS.find((x) => x === sp.get('aba')) ?? 'roles';
  return (
    <Page title={t('admin.security')} back={back(t('module.admin'))}><Tabs value={tab} onChange={(v) => setSp({ aba: v })} tabs={TABS.map((v) => ({ value: v, label: t(`security.${v}`) }))} /><ReauthBar />
      {tab === 'roles' && <Roles />}{tab === 'groups' && <Groups />}{tab === 'users' && <People />}{tab === 'siem' && <SiemTab />}
      {tab === 'session' && <><ParamForm name="security" title={t('security.session')}>{(v, put, issues, disabled) => <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">{([['idleMinutes', 5, 480], ['absoluteMinutes', 30, 1440], ['revalidateMinutes', 5, 480], ['reauthMinutes', 1, 60], ['maxExportsPerUser', 1, 20], ['exportExpiryMinutes', 5, 1440], ['requestsPerMinute', 60, 6000]] as const).map(([k, min, limit]) => <Field key={k} label={t(`security.${k}`)} hint={t('security.range', { min, max: limit })} error={issueOf(t, issues, k)}>{(p) => <NumberInput {...p} disabled={disabled} min={min} limit={limit} value={v[k]} onChange={(n) => put({ [k]: n })} />}</Field>)}</div>}</ParamForm>
        <ParamForm name="audit" title={t('security.audit')}>{(v, put, issues, disabled) => <><Field label={t('security.retentionYears')} hint={t('security.retentionHint')} error={issueOf(t, issues, 'retentionYears')}>{(p) => <NumberInput {...p} disabled={disabled} min={1} limit={30} value={v.retentionYears} onChange={(retentionYears) => put({ retentionYears })} />}</Field>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">{([['alertAttempts', 3, 20], ['alertHours', 1, 168]] as const).map(([k, min, limit]) => <Field key={k} label={t(`security.${k}`)} hint={t('security.range', { min, max: limit })} error={issueOf(t, issues, k)}>{(p) => <NumberInput {...p} disabled={disabled} min={min} limit={limit} value={v[k]} onChange={(n) => put({ [k]: n })} />}</Field>)}</div></>}</ParamForm></>}</Page>
  );
}
const emptyRole = (): RoleInput => ({ name: '', departmentScoped: false, levels: Object.fromEntries(MODULES.map((m) => [m, 0])) as RoleInput['levels'], capabilities: Object.fromEntries(CAPABILITIES.map((c) => [c, false])) as RoleInput['capabilities'] });
type RoleEdit = RoleInput & { id: number | null; version: number };
function Roles() {
  const { t } = useI18n(), edit = useCanEdit(), load = useLoad<Role[]>('/admin/roles'), { run, busy, error, issues, clear } = useAction(), { confirm } = useFeedback();
  // O formulário aberto também volta depois da confirmação de identidade.
  const [f, set, draft] = useDraft<RoleEdit | null>('role', () => null), close = () => { draft.clean(); set(null); draft.clean(); clear(); };
  const start = (r: Role | null) => { clear(); set(r ? { id: r.id, version: r.version, name: r.name, departmentScoped: r.departmentScoped, levels: r.levels, capabilities: r.capabilities } : { ...emptyRole(), id: null, version: 0 }); };
  const save = async () => { if (!f) return; const { id, version, ...d } = f; if (await run(() => (id === null ? api.post('/admin/roles', d) : api.put(`/admin/roles/${id}`, { ...d, version })), t('admin.saved'))) { close(); load.reload(); } };
  const remove = async (r: Role) => { if (await confirm({ title: t('records.delete'), text: t('records.deleteText', { name: r.name }), action: t('ui.delete'), danger: true })) void run(async () => { await api.del(`/admin/roles/${r.id}`); load.reload(); }, t('records.deleted')); };
  const manager = f?.levels.admin === 2, cap = (c: (typeof CAPABILITIES)[number]) => (c === 'export' ? true : !manager && f!.levels[DECISION_MODULE[c]] > 0);
  return (
    <Loaded load={load}>{(l) => <><p>{t('security.rolesText')}</p>{edit && <div><Btn kind="primary" onClick={() => start(null)}>{t('security.addRole')}</Btn></div>}{!f && <ErrorNote error={error} />}
      <Table label={t('security.roles')}><thead><tr><th className="min-w-32">{t('security.role')}</th>{MODULES.map((m) => <th key={m}>{t(`module.${m}`)}</th>)}<th className="min-w-28">{t('security.caps')}</th>{edit && <th>{t('ui.action')}</th>}</tr></thead><tbody>{l.map((r) => <tr key={r.id}><td><b>{r.name}</b>{r.departmentScoped && <span className="block text-sm text-muted">{t('security.scoped')}</span>}</td>{MODULES.map((m) => <td key={m}>{t(`level.${r.levels[m] as 0 | 1 | 2}`)}</td>)}<td>{CAPABILITIES.filter((c) => r.capabilities[c]).map((c) => t(`cap.${c}`)).join(', ') || '—'}</td>{edit && <td>{r.own ? <span className="text-sm text-muted">{t('security.own')}</span> : <><Btn kind="link" onClick={() => start(r)}>{t('ui.edit')}</Btn>{r.key !== 'admin' && !r.groups && <Btn kind="link" disabled={busy} onClick={() => void remove(r)}>{t('ui.delete')}</Btn>}</>}</td>}</tr>)}</tbody></Table>
      <Dialog title={f?.id === null ? t('security.addRole') : (f?.name ?? '')} open={!!f} onClose={close}>{f && <><ErrorNote error={error} /><Field label={t('records.name')} required error={issueOf(t, issues, 'name')}>{(p) => <Text {...p} value={f.name} max={60} onChange={(name) => set({ ...f, name })} />}</Field>
        {MODULES.map((m) => <Field key={m} label={t(`module.${m}`)}>{(p) => <Select {...p} value={String(f.levels[m])} onChange={(v) => { const levels = { ...f.levels, [m]: Number(v) } as Record<ModuleKey, number>, admin = levels.admin === 2; set({ ...f, levels, departmentScoped: f.departmentScoped && !admin, capabilities: { ...f.capabilities, ...Object.fromEntries(DECISIONS.map((c) => [c, f.capabilities[c] && !admin && levels[DECISION_MODULE[c]] > 0])) } }); }} options={(maxLevel(m) === 1 ? ([0, 1] as const) : ([0, 1, 2] as const)).map((n) => ({ value: String(n), label: t(`level.${n}`) }))} />}</Field>)}
        <div>{CAPABILITIES.map((c) => <Check key={c} checked={f.capabilities[c]} disabled={!cap(c)} onChange={(v) => set({ ...f, capabilities: { ...f.capabilities, [c]: v } })}>{t(`cap.${c}`)}</Check>)}<Check checked={f.departmentScoped} disabled={manager} onChange={(departmentScoped) => set({ ...f, departmentScoped })}>{t('security.scoped')}</Check></div><Note>{t('security.acceptHelp')}</Note>{manager && <Note>{t('error.ADMIN_CANNOT_DECIDE')}</Note>}<div className="flex justify-end"><Btn kind="primary" disabled={busy || !f.name.trim()} onClick={() => void save()}>{t('ui.save')}</Btn></div></>}</Dialog></>}</Loaded>
  );
}
type GroupEdit = { objectId: string; name: string; roleId: string; departmentId: string; isNew: boolean };
function Groups() {
  const { t } = useI18n(), edit = useCanEdit(), load = useLoad<Group[]>('/admin/groups'), roles = useLoad<Role[]>('/admin/roles'), org = useLoad<{ id: number; name: string }[]>('/admin/org'), [page, setPage] = useState(1), { run, busy, error, issues, clear } = useAction(), { confirm } = useFeedback();
  const [f, set, draft] = useDraft<GroupEdit | null>('group', () => null), close = () => { set(null); draft.clean(); clear(); };
  const save = async () => { if (!f) return; if (await run(() => api.put('/admin/groups', { objectId: f.objectId.trim(), name: f.name, roleId: f.roleId ? Number(f.roleId) : null, departmentId: f.departmentId ? Number(f.departmentId) : null }), t('admin.saved'))) { close(); load.reload(); } };
  const remove = async (g: Group) => { if (await confirm({ title: t('security.unlink'), text: t('security.unlinkText', { name: g.name }), action: t('security.unlink'), danger: true })) void run(async () => { await api.del(`/admin/groups/${g.objectId}`); load.reload(); }, t('security.unlinked')); };
  return (
    <Loaded load={load}>{(l) => <><p>{t('security.groupsText')}</p>{edit && <div><Btn kind="primary" onClick={() => { clear(); set({ objectId: '', name: '', roleId: '', departmentId: '', isNew: true }); }}>{t('security.addGroup')}</Btn></div>}{!f && <ErrorNote error={error} />}
      {l.length ? <><Table label={t('security.groups')}><thead><tr><th className="min-w-40">{t('security.group')}</th><th>{t('security.objectId')}</th><th>{t('security.role')}</th><th>{t('ui.department')}</th>{edit && <th>{t('ui.action')}</th>}</tr></thead><tbody>{l.slice((page - 1) * 10, page * 10).map((g) => <tr key={g.objectId}><td><b>{g.name}</b></td><td><code className="text-xs">{g.objectId}</code></td><td>{g.roleName ?? '—'}</td><td>{g.departmentName ?? '—'}</td>{edit && <td>{g.own ? <span className="text-sm text-muted">{t('security.ownGroup')}</span> : <><Btn kind="link" onClick={() => { clear(); set({ objectId: g.objectId, name: g.name, roleId: String(g.roleId ?? ''), departmentId: String(g.departmentId ?? ''), isNew: false }); }}>{t('ui.edit')}</Btn><Btn kind="link" disabled={busy} onClick={() => void remove(g)}>{t('security.unlink')}</Btn></>}</td>}</tr>)}</tbody></Table><Pager page={page} total={l.length} onPage={setPage} /></> : <Empty>{t('security.noGroups')}</Empty>}
      <Dialog title={t(f?.isNew ? 'security.addGroup' : 'security.editGroup')} open={!!f} onClose={close}>{f && <><ErrorNote error={error ?? roles.error ?? org.error} /><Field label={t('security.group')} required error={issueOf(t, issues, 'name')}>{(p) => <Text {...p} value={f.name} max={120} onChange={(name) => set({ ...f, name })} />}</Field><Field label={t('security.objectId')} hint={t('security.objectIdHint')} required error={issueOf(t, issues, 'objectId')}>{(p) => <Text {...p} disabled={!f.isNew} value={f.objectId} max={40} onChange={(objectId) => set({ ...f, objectId })} />}</Field>
        <Field label={t('security.role')} error={issueOf(t, issues, 'roleId')}>{(p) => <Select {...p} value={f.roleId} empty={t('security.none')} onChange={(roleId) => set({ ...f, roleId })} options={(roles.data ?? []).map((r) => ({ value: String(r.id), label: r.name }))} />}</Field><Field label={t('ui.department')} hint={t('security.departmentHint')}>{(p) => <Select {...p} value={f.departmentId} empty={t('security.none')} onChange={(departmentId) => set({ ...f, departmentId })} options={(org.data ?? []).map((d) => ({ value: String(d.id), label: d.name }))} />}</Field>
        <div className="flex justify-end"><Btn kind="primary" disabled={busy || !f.name.trim() || !f.objectId.trim() || (!f.roleId && !f.departmentId)} onClick={() => void save()}>{t('ui.save')}</Btn></div></>}</Dialog></>}</Loaded>
  );
}
function People() {
  const { t, time } = useI18n(), edit = useCanEdit(), [q, setQ] = useState(''), typed = useDebounced(q.trim()), [page, setPage] = useState(1), load = useLoad<{ total: number; items: User[] }>(`/admin/users${query({ q: typed, page })}`), { run, busy, error } = useAction(), { confirm } = useFeedback();
  const toggle = async (u: User) => { if (u.active && !(await confirm({ title: t('security.deactivate'), text: t('security.deactivateText'), action: t('security.deactivate') }))) return; void run(async () => { await api.put(`/admin/users/${u.id}/active`, { active: !u.active, version: u.version }); load.reload(); }, t('admin.saved')); };
  const erase = async (u: User) => { if (await confirm({ title: t('security.erase'), text: t('security.eraseText'), action: t('security.erase'), danger: true })) void run(async () => { await api.del(`/admin/users/${u.id}`); load.reload(); }, t('security.erased')); };
  return (
    <><p>{t('security.usersText')}</p><Text aria-label={t('security.searchUser')} placeholder={t('security.searchUser')} value={q} onChange={(v) => { setQ(v); setPage(1); }} max={120} className="sm:max-w-sm" /><ErrorNote error={error} />
      <Loaded load={load}>{(d) => (d.items.length ? <><Table label={t('security.users')}><thead><tr><th>{t('records.name')}</th><th>{t('security.email')}</th><th>{t('ui.status')}</th><th>{t('security.lastLogin')}</th>{edit && <th>{t('ui.action')}</th>}</tr></thead><tbody>{d.items.map((u) => <tr key={u.id}><td><b>{u.name ?? `#${u.id}`}</b></td><td>{u.email ?? '—'}</td><td>{u.active ? <Chip tone="ok">{t('ui.active')}</Chip> : <Chip>{t('ui.inactive')}</Chip>}</td><td>{time(u.lastLoginAt)}</td>{edit && <td>{u.own ? <span className="text-sm text-muted">{t('security.you')}</span> : <><Btn kind="link" disabled={busy} onClick={() => void toggle(u)}>{t(u.active ? 'security.deactivate' : 'security.activate')}</Btn><Btn kind="link" disabled={busy} onClick={() => void erase(u)}>{t('security.erase')}</Btn></>}</td>}</tr>)}</tbody></Table><Pager page={page} total={d.total} onPage={setPage} /></> : <Empty>{t(typed ? 'ui.noResult' : 'security.noUsers')}</Empty>)}</Loaded></>
  );
}
export function NotificationSettingsPage() {
  const { t } = useI18n();
  return <Page title={t('admin.notifications')} intro={t('notifications.intro')} back={back(t('module.admin'))}><ReauthBar /><ParamForm name="notifications" title={t('notifications.active')}>{(v, put, _i, disabled) => <ul className="flex flex-col gap-2">{(['requestDue', 'dpiaPending', 'riskAnalysis', 'riskAcceptance', 'acceptanceDue', 'dpiaDraft', 'dpiaDivergence', 'transferUnknown', 'returned', 'reviewDue', 'certificateDue'] as const).map((k) => <li key={k} className="border-t border-line pt-1"><Check checked={v[k]} disabled={disabled} onChange={(x) => put({ [k]: x })}>{t(`notifications.${k}`)}<span className="block text-sm text-muted">{t(`notifications.${k}To`)}</span></Check></li>)}</ul>}</ParamForm><Note>{t('notifications.always')}</Note><MailSection /></Page>;
}
