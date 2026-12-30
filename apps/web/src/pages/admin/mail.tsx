import { type FormEvent, useState } from 'react';
import { MAIL_TYPES, type MailFailure, type MailInput, type MailStatus, type MailType } from '@csd/shared';
import { api, query } from '../../lib/api.js';
import { useDraft, useLoad } from '../../lib/hooks.js';
import { useI18n } from '../../lib/i18n.js';
import { Chip, Empty, Facts, Loaded, Pager, Table } from '../../ui/data.js';
import { Dialog, ErrorNote, issueOf, Note, useAction } from '../../ui/feedback.js';
import { Area, Btn, Check, Field, Text } from '../../ui/form.js';
import { useCanEdit } from './common.js';

type Config = Omit<MailInput, 'version'>;
interface View { real: boolean; ready: boolean; version: number; config: Config; certificate: { validTo: string; days: number } | null; pending: number }
interface Message { id: number; kind: 'NOTICE' | 'DIGEST' | 'TEST'; status: MailStatus; attempts: number; at: string; error: MailFailure | null; userId: number; name: string | null; email: string | null; types: MailType[]; subject: string | null; body: string | null }
const TONE: Partial<Record<MailStatus, 'ok' | 'bad' | 'warn'>> = { SENT: 'ok', SIMULATED: 'ok', FAILED: 'bad', REFUSED: 'warn' };

export function MailSection() {
  const load = useLoad<View>('/admin/mail'), [round, setRound] = useState(0), done = () => { load.reload(); setRound((n) => n + 1); };
  return <Loaded load={load}>{(v) => <><Status v={v} onDone={done} /><Editor key={v.version} v={v} onSaved={done} /><History key={`h${round}`} /></>}</Loaded>;
}
function Status({ v, onDone }: { v: View; onDone(): void }) {
  const { t, day } = useI18n(), edit = useCanEdit(), { run, busy, error } = useAction(), cert = v.certificate;
  const test = async () => { await run(() => api.post('/admin/mail/test'), t('mailing.tested')); onDone(); };
  return (
    <section className="card flex flex-col gap-4"><div className="flex flex-wrap items-center gap-3"><h2>{t('mailing.title')}</h2>{!v.ready ? <Chip>{t('mailing.off')}</Chip> : v.real ? <Chip tone="ok">{t('mailing.on')}</Chip> : <Chip tone="warn">{t('mailing.simulated')}</Chip>}</div>
      <p className="text-muted">{!v.ready ? t(v.real ? 'mailing.offRealText' : 'mailing.offText') : v.real ? t('mailing.onText', { sender: v.config.sender }) : t('mailing.simulatedText')}</p>
      {v.ready && <Facts items={[[t('mailing.pending'), String(v.pending)], ...(cert ? [[t('mailing.certificate'), day(cert.validTo)] as [string, string]] : [])]} />}
      {cert && cert.days <= 30 && <Note tone="warn">{t(cert.days < 0 ? 'notice.mailCertificate.late' : 'notice.mailCertificate', { days: Math.abs(cert.days) })}</Note>}
      <ErrorNote error={error} />{edit && v.ready && <div><Btn disabled={busy} onClick={() => void test()}>{t('mailing.test')}</Btn></div>}</section>
  );
}
function Editor({ v, onSaved }: { v: View; onSaved(): void }) {
  const { t } = useI18n(), off = !useCanEdit(), { run, busy, error, issues } = useAction(), [d, set, draft] = useDraft<Omit<Config, 'domains'> & { domains: string }>(`mail.${v.version}`, () => ({ ...v.config, domains: v.config.domains.join('\n') })), put = (o: Partial<typeof d>) => set((x) => ({ ...x, ...o })), err = (f: string) => issueOf(t, issues, f);
  const save = async (e: FormEvent) => { e.preventDefault(); if (await run(async () => { await api.put('/admin/mail', { ...d, sender: d.sender.trim(), domains: d.domains.split(/[\s,;]+/).filter(Boolean), version: v.version }); draft.clean(); }, t('mailing.saved'))) onSaved(); };
  // O servidor aponta o item da lista ("domains.0"): o erro aparece no campo inteiro.
  const domains = issues.find((i) => i.field.startsWith('domains'));
  return (
    <form className="card flex flex-col gap-4" onSubmit={(e) => void save(e)}><h2>{t('mailing.settings')}</h2>{draft.restored && <Note tone="ok" role="status">{t('draft.restored')}</Note>}
      <Field label={t('mailing.sender')} hint={t('mailing.senderHint')} required={v.real} error={err('sender')}>{(p) => <Text {...p} disabled={off} value={d.sender} max={120} onChange={(sender) => put({ sender })} />}</Field>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">{(['tenantId', 'clientId'] as const).map((k) => <Field key={k} label={t(`mailing.${k}`)} hint={t('mailing.idHint')} required={v.real} error={err(k)}>{(p) => <Text {...p} disabled={off} value={d[k]} max={40} onChange={(x) => put({ [k]: x })} />}</Field>)}</div>
      <Field label={t('mailing.domains')} hint={t('mailing.domainsHint')} error={domains && issueOf(t, [{ ...domains, field: 'domains' }], 'domains')}>{(p) => <Area {...p} disabled={off} value={d.domains} max={2500} rows={3} onChange={(x) => put({ domains: x })} />}</Field>
      <fieldset className="flex flex-col gap-2"><legend className="mb-2 font-bold">{t('mailing.types')}</legend><p className="text-sm text-muted">{t('mailing.digest')}</p><ul className="flex flex-col gap-2">{MAIL_TYPES.map((k) => <li key={k} className="border-t border-line pt-1"><Check checked={d.types.includes(k)} disabled={off} onChange={(on) => put({ types: MAIL_TYPES.filter((x) => (x === k ? on : d.types.includes(x))) })}>{t(`mail.${k}`)}<span className="block text-sm text-muted">{t(`mailing.when.${k}`)}</span></Check></li>)}</ul></fieldset>
      <ErrorNote error={error} />{!off && <div><Btn type="submit" kind="primary" disabled={busy || !draft.dirty}>{t('ui.save')}</Btn></div>}</form>
  );
}
function History() {
  const { t, time } = useI18n(), [page, setPage] = useState(1), load = useLoad<{ total: number; items: Message[] }>(`/admin/mail/messages${query({ page })}`), [open, setOpen] = useState<Message | null>(null);
  return (
    <section className="card flex flex-col gap-4"><h2>{t('mailing.history')}</h2><Loaded load={load}>{(d) => (d.items.length ? <><Table label={t('mailing.history')}><thead><tr><th>{t('mailing.when')}</th><th className="min-w-32">{t('mailing.person')}</th><th className="min-w-40">{t('mailing.what')}</th><th className="min-w-32">{t('mailing.result')}</th></tr></thead><tbody>{d.items.map((m) => <tr key={m.id}><td>{time(m.at)}</td><td>{m.name ?? `#${m.userId}`}</td><td><span className="block">{m.kind === 'TEST' ? t('mailing.isTest') : m.types.map((x) => t(`mail.${x}`)).join('; ')}</span>{m.body !== null && <Btn kind="link" onClick={() => setOpen(m)}>{t('mailing.open')}</Btn>}</td><td><Chip tone={TONE[m.status] ?? 'off'}>{t(`mailing.status.${m.status}`)}</Chip>{m.attempts > 1 && <span className="block text-sm text-muted">{t('mailing.attempts', { count: m.attempts })}</span>}{m.error && <span className="block text-sm text-muted">{t(`error.MAIL_${m.error}`)}</span>}</td></tr>)}</tbody></Table><Pager page={page} total={d.total} onPage={setPage} /></> : <Empty>{t('mailing.none')}</Empty>)}</Loaded>
      <Dialog title={open?.subject ?? ''} open={!!open} onClose={() => setOpen(null)}>{open && <>{open.email && <p className="text-sm text-muted">{t('mailing.to')}: {open.email}</p>}<p className="whitespace-pre-wrap break-words">{open.body}</p></>}</Dialog></section>
  );
}
