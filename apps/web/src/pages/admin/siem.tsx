import { type FormEvent, useState } from 'react';
import { SIEM_FORMATS, SIEM_TARGETS, type SiemFailure, type SiemInput, type SiemTarget } from '@csd/shared';
import { api } from '../../lib/api.js';
import { useDraft, useLoad } from '../../lib/hooks.js';
import { useI18n } from '../../lib/i18n.js';
import { Chip, Facts, Loaded } from '../../ui/data.js';
import { ErrorNote, issueOf, Note, useAction } from '../../ui/feedback.js';
import { Area, Btn, Check, Field, NumberInput, Select, Text } from '../../ui/form.js';
import { useCanEdit } from './common.js';

type Config = Omit<SiemInput, 'secret' | 'secret2' | 'version'>;
interface View { version: number; config: Config | null; source: string; savedKeys: number; status: { pending: number; oldest: string | null; failing: boolean; lastDeliveryAt: string | null; lastErrorAt: string | null; lastError: SiemFailure | null } }
const EMPTY: Config = { target: 'QRADAR', enabled: false, host: '', port: 6514, url: '', format: 'LEEF', framing: 'LF', headerName: '', ca: '' };
const TARGETS = Object.keys(SIEM_TARGETS) as SiemTarget[];

export function SiemTab() { const load = useLoad<View>('/admin/siem'); return <Loaded load={load}>{(v) => <><Status v={v} onDone={load.reload} /><Editor key={v.version} v={v} onSaved={load.reload} /></>}</Loaded>; }
function Status({ v, onDone }: { v: View; onDone(): void }) {
  const { t, time } = useI18n(), edit = useCanEdit(), { run, busy, error } = useAction(), s = v.status, on = v.config?.enabled ?? false;
  const test = async () => { await run(() => api.post('/admin/siem/test'), t('siem.tested')); onDone(); };
  return (
    <section className="card flex flex-col gap-4"><div className="flex flex-wrap items-center gap-3"><h2>{t('siem.status')}</h2>{!on ? <Chip>{t('siem.off')}</Chip> : s.failing ? <Chip tone="bad">{t('siem.failing')}</Chip> : <Chip tone="ok">{t('siem.on')}</Chip>}</div><p className="text-muted">{t('siem.intro')}</p>
      {on && <Facts items={[[t('siem.pending'), String(s.pending)], [t('siem.oldest'), s.oldest ? time(s.oldest) : ''], [t('siem.lastDelivery'), s.lastDeliveryAt ? time(s.lastDeliveryAt) : ''], ...(s.lastErrorAt ? [[t('siem.lastError'), time(s.lastErrorAt)] as [string, string]] : [])]} />}
      {on && s.failing && s.lastError && <Note tone="warn">{t(`error.SIEM_${s.lastError}`)}</Note>}<ErrorNote error={error} />{edit && v.config && <div><Btn disabled={busy} onClick={() => void test()}>{t('siem.test')}</Btn></div>}</section>
  );
}
function Editor({ v, onSaved }: { v: View; onSaved(): void }) {
  // As chaves digitadas ficam só na memória da página: não entram no rascunho guardado no navegador.
  const { t } = useI18n(), edit = useCanEdit(), off = !edit, { run, busy, error, issues } = useAction(), [d, set, draft] = useDraft<Config>(`siem.${v.version}`, () => v.config ?? EMPTY), [k, setK] = useState({ secret: '', secret2: '' }), put = (o: Partial<Config>) => set((x) => ({ ...x, ...o }));
  const kind = SIEM_TARGETS[d.target], syslog = kind.transport === 'syslog', err = (f: string) => issueOf(t, issues, f), kept = v.savedKeys > 0 && v.config?.target === d.target ? t('siem.keyKept') : undefined;
  const save = async (e: FormEvent) => { e.preventDefault(); if (await run(async () => { await api.put('/admin/siem', { ...d, port: d.port || 6514, format: kind.format ?? d.format, ...k, version: v.version }); draft.clean(); }, t('siem.saved'))) onSaved(); };
  return (
    <form className="card flex flex-col gap-4" onSubmit={(e) => void save(e)}><h2>{t('siem.destination')}</h2>{draft.restored && <Note tone="ok" role="status">{t('draft.restored')}</Note>}
      <Field label={t('siem.target')} hint={t(`siem.help.${d.target}`)}>{(p) => <Select {...p} disabled={off} value={d.target} onChange={(x) => x && put({ target: x, port: d.port || 6514 })} options={TARGETS.map((x) => ({ value: x, label: t(`siem.target.${x}`) }))} className="sm:max-w-sm" />}</Field>
      {syslog ? <div className="grid grid-cols-1 gap-4 md:grid-cols-2"><Field label={t('siem.host')} hint={t('siem.hostHint')} required error={err('host')}>{(p) => <Text {...p} disabled={off} value={d.host} max={253} onChange={(host) => put({ host })} />}</Field><Field label={t('siem.port')} error={err('port')}>{(p) => <NumberInput {...p} disabled={off} min={1} limit={65535} value={d.port} onChange={(port) => put({ port })} />}</Field>
        {kind.format === null && <Field label={t('siem.format')}>{(p) => <Select {...p} disabled={off} value={d.format} onChange={(x) => x && put({ format: x })} options={SIEM_FORMATS.map((x) => ({ value: x, label: x }))} />}</Field>}<div className="md:col-span-2"><Facts items={[[t('siem.source'), v.source]]} /></div><Field label={t('siem.framing')} hint={t('siem.framingHint')}>{(p) => <Select {...p} disabled={off} value={d.framing} onChange={(x) => x && put({ framing: x })} options={(['LF', 'OCTET'] as const).map((x) => ({ value: x, label: t(`siem.framing.${x}`) }))} />}</Field></div>
        : <><Field label={t('siem.url')} hint={t('siem.urlHint')} required error={err('url')}>{(p) => <Text {...p} disabled={off} value={d.url} max={500} onChange={(url) => put({ url })} />}</Field><div className="grid grid-cols-1 gap-4 md:grid-cols-2">{d.target === 'HTTPS' && <Field label={t('siem.headerName')} required error={err('headerName')}>{(p) => <Text {...p} disabled={off} value={d.headerName} max={60} onChange={(headerName) => put({ headerName })} />}</Field>}
          <Field label={t(d.target === 'SPLUNK' ? 'siem.key.SPLUNK' : d.target === 'GOOGLE' ? 'siem.key.GOOGLE' : 'siem.key')} hint={kept} error={err('secret')}>{(p) => <Text {...p} disabled={off} type="password" autoComplete="new-password" value={k.secret} max={2000} onChange={(secret) => setK({ ...k, secret })} />}</Field>
          {kind.secrets === 2 && <Field label={t('siem.key2')} hint={kept} error={err('secret2')}>{(p) => <Text {...p} disabled={off} type="password" autoComplete="new-password" value={k.secret2} max={2000} onChange={(secret2) => setK({ ...k, secret2 })} />}</Field>}</div></>}
      <Field label={t('siem.ca')} hint={t('siem.caHint')} error={err('ca')}>{(p) => <Area {...p} disabled={off} value={d.ca} max={20000} rows={4} onChange={(ca) => put({ ca })} />}</Field>
      <div><Check checked={d.enabled} disabled={off} onChange={(enabled) => put({ enabled })}>{t('siem.enabled')}<span className="block text-sm text-muted">{t('siem.enabledHint')}</span></Check></div><ErrorNote error={error} />{edit && <div><Btn type="submit" kind="primary" disabled={busy || (!draft.dirty && !k.secret && !k.secret2)}>{t('ui.save')}</Btn></div>}</form>
  );
}
