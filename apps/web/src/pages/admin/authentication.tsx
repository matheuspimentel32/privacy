import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { api, ApiError } from '../../lib/api.js';
import { useDraft, useLoad } from '../../lib/hooks.js';
import { useI18n } from '../../lib/i18n.js';
import { useSession } from '../../lib/session.js';
import { Chip, Facts, Loaded, Page } from '../../ui/data.js';
import { Dialog, ErrorNote, errorText, issueOf, Note, useAction } from '../../ui/feedback.js';
import { Area, Btn, Field, Text } from '../../ui/form.js';
import { back, ReauthBar, useCanEdit } from './common.js';

interface Claims { objectId: string; name: string; email: string; groups: string }
interface Config { id: number; version: number; metadataUrl: string; idpIssuer: string; loginUrl: string; logoutUrl: string; tenantId: string; claims: Claims; certificates: { value: string; validTo: string; fingerprint: string }[]; testedAt: string | null; activatedAt: string | null }
interface Sso { entityId: string; acsUrl: string; active: Config | null; draft: Config | null; defaultClaims: Claims; adminGroups: number }

export function AuthenticationPage() {
  const { t } = useI18n(), load = useLoad<Sso>('/admin/sso'), [sp] = useSearchParams(), result = sp.get('teste'), erro = sp.get('erro');
  return (
    <Page title={t('admin.authentication')} intro={t('sso.intro')} back={back(t('module.admin'))}>
      {result === 'ok' && <Note tone="ok" role="status">{t('sso.testOk')}</Note>}{result === 'claims' && <Note tone="error" role="alert">{t('sso.testClaims')}</Note>}{erro && <Note tone="error" role="alert">{errorText(t, new ApiError(erro, 0))}</Note>}
      <ReauthBar /><Loaded load={load}>{(d) => <><Active d={d} /><Editor key={`${d.draft?.id}.${d.draft?.version}`} d={d} onSaved={load.reload} /></>}</Loaded></Page>
  );
}
function Active({ d }: { d: Sso }) {
  const { t, day, time } = useI18n();
  return <section className="card flex flex-col gap-3"><h2>{t('sso.current')} {d.active ? <Chip tone="ok">{t('sso.on')}</Chip> : <Chip tone="warn">{t('sso.off')}</Chip>}</h2><Facts items={[[t('sso.entityId'), <code key="e" className="break-all">{d.entityId}</code>], [t('sso.acs'), <code key="a" className="break-all">{d.acsUrl}</code>], ...(d.active ? [[t('sso.tenant'), d.active.tenantId], [t('sso.activatedAt'), time(d.active.activatedAt)], [t('sso.certificateUntil'), d.active.certificates.map((c) => day(new Date(c.validTo).toISOString())).join(', ')]] as [string, string][] : [])]} /><p className="text-sm text-muted">{t('sso.entraHint')}</p></section>;
}
function Editor({ d, onSaved }: { d: Sso; onSaved(): void }) {
  const { t, day, time } = useI18n(), edit = useCanEdit(), { refresh } = useSession(), { run, busy, error, issues } = useAction(), from = d.draft ?? d.active, [open, setOpen] = useState(false), [typed, setTyped] = useState('');
  const [f, set, draft] = useDraft(`sso.${d.draft?.version ?? 0}`, () => ({ metadataUrl: from?.metadataUrl ?? '', idpIssuer: from?.idpIssuer ?? '', loginUrl: from?.loginUrl ?? '', logoutUrl: from?.logoutUrl ?? '', tenantId: from?.tenantId ?? '', cert1: from?.certificates[0]?.value ?? '', cert2: from?.certificates[1]?.value ?? '', claims: from?.claims ?? d.defaultClaims })), put = (o: Partial<typeof f>) => set((x) => ({ ...x, ...o }));
  const read = () => run(async () => { const m = await api.post<{ idpIssuer: string; tenantId: string; loginUrl: string; logoutUrl: string; certificates: string[] }>('/admin/sso/metadata', { url: f.metadataUrl }); put({ idpIssuer: m.idpIssuer, tenantId: m.tenantId, loginUrl: m.loginUrl, logoutUrl: m.logoutUrl, cert1: m.certificates[0] ?? '', cert2: m.certificates[1] ?? '' }); }, t('sso.metadataRead'));
  const save = async () => { const { cert1, cert2, ...rest } = f; if (await run(async () => { await api.put('/admin/sso', { ...rest, certificates: [cert1, cert2].filter((c) => c.trim()), version: d.draft?.version ?? 0 }); draft.clean(); }, t('sso.saved'))) onSaved(); };
  const test = () => run(async () => { const { url } = await api.post<{ url: string }>('/admin/sso/test'); location.assign(url); });
  const activate = async () => { if (await run(() => api.post('/admin/sso/activate', { confirmation: typed }), t('sso.activated'))) { setOpen(false); await refresh(); onSaved(); } };
  const text = (k: 'idpIssuer' | 'loginUrl' | 'logoutUrl' | 'tenantId') => <Field label={t(`sso.${k}`)} required={k !== 'logoutUrl'} error={issueOf(t, issues, k)}>{(p) => <Text {...p} disabled={!edit} value={f[k]} max={500} onChange={(v) => put({ [k]: v })} />}</Field>;
  return (
    <section className="card flex flex-col gap-4"><h2>{t('sso.draft')}</h2>{draft.restored && <Note tone="ok" role="status">{t('draft.restored')}</Note>}
      <Field label={t('sso.metadataUrl')} hint={t('sso.metadataHint')} error={issueOf(t, issues, 'metadataUrl')}>{(p) => <div className="flex flex-wrap gap-2"><Text {...p} disabled={!edit} value={f.metadataUrl} max={500} className="flex-1 basis-64" onChange={(metadataUrl) => put({ metadataUrl })} />{edit && <Btn disabled={busy || !f.metadataUrl} onClick={() => void read()}>{t('sso.read')}</Btn>}</div>}</Field>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">{text('idpIssuer')}{text('tenantId')}{text('loginUrl')}{text('logoutUrl')}</div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">{(['cert1', 'cert2'] as const).map((k, i) => <Field key={k} label={t(`sso.${k}`)} required={i === 0} hint={t(i ? 'sso.cert2Hint' : 'sso.cert1Hint')} error={issueOf(t, issues, `certificates.${i}`)}>{(p) => <Area {...p} disabled={!edit} value={f[k]} max={10_000} rows={5} onChange={(v) => put({ [k]: v })} />}</Field>)}</div>
      <details><summary className="min-h-11 cursor-pointer py-2 font-bold text-navy">{t('sso.claims')}</summary><div className="grid grid-cols-1 gap-4 md:grid-cols-2">{(['objectId', 'name', 'email', 'groups'] as const).map((k) => <Field key={k} label={t(`sso.claim.${k}`)}>{(p) => <Text {...p} disabled={!edit} value={f.claims[k]} max={300} onChange={(v) => put({ claims: { ...f.claims, [k]: v } })} />}</Field>)}</div></details>
      {d.draft && <p className="text-sm">{d.draft.testedAt ? t('sso.testedAt', { at: time(d.draft.testedAt) }) : t('sso.notTested')} {t('sso.certificateUntil')}: {d.draft.certificates.map((c) => day(new Date(c.validTo).toISOString())).join(', ')}.</p>}{!d.adminGroups && <Note tone="warn">{t('error.SSO_NO_ADMIN_GROUP')}</Note>}<ErrorNote error={error} />
      {edit && <div className="flex flex-wrap gap-2"><Btn kind={d.draft && !draft.dirty ? 'secondary' : 'primary'} disabled={busy} onClick={() => void save()}>{t('sso.save')}</Btn><Btn disabled={busy || !d.draft || draft.dirty} onClick={() => void test()}>{t('sso.test')}</Btn><Btn kind={d.draft?.testedAt && !draft.dirty ? 'primary' : 'secondary'} disabled={busy || !d.draft?.testedAt || draft.dirty || !d.adminGroups} onClick={() => { setTyped(''); setOpen(true); }}>{t('sso.activate')}</Btn></div>}{draft.dirty && d.draft && <p className="text-sm text-muted">{t('sso.saveFirst')}</p>}
      <Dialog title={t('sso.activate')} open={open} onClose={() => setOpen(false)}><Note tone="warn">{t('sso.impact')}</Note><ErrorNote error={error} /><Field label={t('ui.typeToConfirm', { word: 'ATIVAR' })}>{(p) => <Text {...p} value={typed} max={20} autoComplete="off" onChange={setTyped} />}</Field><div className="flex justify-end"><Btn kind="primary" disabled={busy || typed !== 'ATIVAR'} onClick={() => void activate()}>{t('sso.activate')}</Btn></div></Dialog></section>
  );
}
