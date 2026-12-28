import { useState } from 'react';
import { isMessageKey } from '@csd/shared';
import { api, exportFile } from '../../lib/api.js';
import { useLoad } from '../../lib/hooks.js';
import { useI18n } from '../../lib/i18n.js';
import { useMe } from '../../lib/session.js';
import { Page, Table } from '../../ui/data.js';
import { ErrorNote, Note, useAction, useFeedback } from '../../ui/feedback.js';
import { Btn, Field, Select, Text } from '../../ui/form.js';
import { back, ReauthBar, useCanEdit } from './common.js';

interface Preview { kind: 'full' | 'config'; createdAt: string; changes: { table: string; current: number; file: number }[]; groupsLost: string[] }
export function BackupPage() {
  const { t, time } = useI18n(), me = useMe(), edit = useCanEdit(), org = useLoad<{ id: number; name: string }[]>('/admin/org'), { run, busy, error } = useAction(), { toast } = useFeedback(), [dep, setDep] = useState(''), [file, setFile] = useState<File | null>(null), [p, setP] = useState<Preview | null>(null), [typed, setTyped] = useState(''), [word, setWord] = useState('');
  const save = (path: string) => run(() => exportFile(path), t('ui.exported')), check = (f: File) => run(async () => { setP(null); setTyped(''); setFile(f); setP(await api.file<Preview>('/admin/backup/preview', f, 'application/octet-stream')); });
  const restore = async () => { if (await run(() => api.file('/admin/backup/restore?confirmation=RESTAURAR', file!, 'application/octet-stream'))) { toast(t('backup.restored')); setP(null); setFile(null); setTyped(''); } };
  const defaults = async () => { if (await run(() => api.post('/admin/backup/defaults', { confirmation: word }), t('backup.defaultsDone'))) setWord(''); };
  return (
    <Page title={t('admin.backup')} intro={t('backup.intro')} back={back(t('module.admin'))}><ReauthBar /><ErrorNote error={error ?? org.error} />
      {me.caps.export && <section className="card flex flex-col gap-4"><h2>{t('backup.export')}</h2><p>{t('backup.exportText')}</p><div className="flex flex-wrap gap-2"><Btn kind="primary" disabled={busy} onClick={() => void save('/admin/backup/export/full')}>{t('backup.full')}</Btn><Btn disabled={busy} onClick={() => void save('/admin/backup/export/config')}>{t('backup.config')}</Btn></div>
        <Field label={t('backup.byDepartment')}>{(f) => <div className="flex flex-wrap gap-2"><Select {...f} value={dep} empty={t('ui.select')} onChange={setDep} options={(org.data ?? []).map((d) => ({ value: String(d.id), label: d.name }))} className="sm:max-w-xs" /><Btn disabled={busy || !dep} onClick={() => void save(`/admin/backup/export-department/${dep}`)}>{t('ui.exportCsv')}</Btn></div>}</Field></section>}
      {edit && <><section className="card flex flex-col gap-4"><h2>{t('backup.restore')}</h2><p>{t('backup.restoreText')}</p><label className="flex flex-col gap-1.5"><span className="font-bold text-navy">{t('backup.file')}</span><input type="file" accept=".json,application/json" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) void check(f); e.target.value = ''; }} className="input file:mr-3 file:min-h-8 file:rounded file:border-0 file:bg-navy file:px-3 file:text-white" /></label>
        {p && <><p><b>{t(p.kind === 'full' ? 'backup.full' : 'backup.config')}</b>, {time(p.createdAt)}</p><Table label={t('backup.changes')}><thead><tr><th>{t('backup.content')}</th><th>{t('backup.now')}</th><th>{t('backup.inFile')}</th></tr></thead><tbody>{p.changes.map((c) => { const k = `table.${c.table}`; return <tr key={c.table}><td>{isMessageKey(k) ? t(k) : c.table}</td><td>{c.current}</td><td>{c.file}</td></tr>; })}</tbody></Table>{p.groupsLost.length > 0 && <Note tone="warn">{t('backup.groupsLost')} {p.groupsLost.join(', ')}.</Note>}<Note tone="warn">{t(p.kind === 'full' ? 'backup.fullWarn' : 'backup.configWarn')}</Note>
          <Field label={t('ui.typeToConfirm', { word: 'RESTAURAR' })}>{(f) => <Text {...f} value={typed} max={20} autoComplete="off" onChange={setTyped} />}</Field><div><Btn kind="danger" disabled={busy || typed !== 'RESTAURAR'} onClick={() => void restore()}>{t('backup.restore')}</Btn></div></>}</section>
        <section className="card flex flex-col gap-4"><h2>{t('backup.defaults')}</h2><p>{t('backup.defaultsText')}</p><Field label={t('ui.typeToConfirm', { word: 'RESTAURAR' })}>{(f) => <Text {...f} value={word} max={20} autoComplete="off" onChange={setWord} />}</Field><div><Btn kind="danger" disabled={busy || word !== 'RESTAURAR'} onClick={() => void defaults()}>{t('backup.defaults')}</Btn></div></section></>}</Page>
  );
}
