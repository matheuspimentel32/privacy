import { type ReactNode, useEffect, useState } from 'react';
import { type ParameterKey, type Parameters } from '@csd/shared';
import { api } from '../../lib/api.js';
import { useDraft, useLoad } from '../../lib/hooks.js';
import { useI18n } from '../../lib/i18n.js';
import { useMe } from '../../lib/session.js';
import { Loaded } from '../../ui/data.js';
import { ErrorNote, Note, useAction, useFeedback } from '../../ui/feedback.js';
import { Btn } from '../../ui/form.js';
import type { Issue } from '../../lib/api.js';

export const useCanEdit = (): boolean => useMe().levels.admin === 2;
export const back = (label: string) => ({ to: '/administracao', label });
/** Pede a confirmação de identidade antes de a pessoa preencher, para ela não ser interrompida no fim. */
export function ReauthBar() {
  const { t } = useI18n(), me = useMe(), { askReauth } = useFeedback(), until = me.session.reauthUntil, [valid, setValid] = useState(false);
  useEffect(() => { const check = () => setValid(!!until && Date.parse(until) > Date.now()); const first = setTimeout(check, 0), h = setInterval(check, 5000); return () => { clearTimeout(first); clearInterval(h); }; }, [until]);
  if (!useCanEdit()) return null;
  return valid ? <Note tone="ok">{t('reauth.valid')}</Note> : <Note><span className="flex flex-wrap items-center gap-3">{t('reauth.bar')}<Btn onClick={() => askReauth()}>{t('reauth.action')}</Btn></span></Note>;
}
/** Edita um grupo de parâmetros. Versão conferida no servidor. */
export function ParamForm<K extends ParameterKey>({ name, title, children }: { name: K; title: string; children(v: Parameters[K], put: (o: Partial<Parameters[K]>) => void, issues: Issue[], disabled: boolean): ReactNode }) {
  const load = useLoad<{ value: Parameters[K]; version: number }>(`/admin/parameters/${name}`);
  return <Loaded load={load}>{(d) => <ParamEditor key={d.version} name={name} title={title} data={d} onSaved={load.reload}>{children}</ParamEditor>}</Loaded>;
}
function ParamEditor<K extends ParameterKey>({ name, title, data, onSaved, children }: { name: K; title: string; data: { value: Parameters[K]; version: number }; onSaved(): void; children(v: Parameters[K], put: (o: Partial<Parameters[K]>) => void, issues: Issue[], disabled: boolean): ReactNode }) {
  const { t } = useI18n(), edit = useCanEdit(), { run, busy, error, issues } = useAction(), [v, set, draft] = useDraft<Parameters[K]>(`param.${name}.${data.version}`, () => data.value);
  const save = async () => { if (await run(async () => { await api.put(`/admin/parameters/${name}`, { value: v, version: data.version }); draft.clean(); }, t('admin.saved'))) onSaved(); };
  return (
    <form className="card flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); void save(); }}><h2>{title}</h2>{draft.restored && <Note tone="ok" role="status">{t('draft.restored')}</Note>}{children(v, (o) => set((x) => ({ ...x, ...o })), issues, !edit)}<ErrorNote error={error} />{edit && <div><Btn type="submit" kind="primary" disabled={busy || !draft.dirty}>{t('ui.save')}</Btn></div>}</form>
  );
}
