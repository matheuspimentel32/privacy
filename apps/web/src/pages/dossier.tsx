import { FileText } from 'lucide-react';
import { useState } from 'react';
import { api, exportFile } from '../lib/api.js';
import { useI18n } from '../lib/i18n.js';
import { Page } from '../ui/data.js';
import { Dialog, ErrorNote, Note, useAction } from '../ui/feedback.js';
import { Btn } from '../ui/form.js';

/** Avisa sobre nomes em texto livre antes de gerar e mostra o código de conferência depois. */
export function DossierButton({ path }: { path: string }) {
  const { t, locale } = useI18n(), { run, busy, error, clear } = useAction(), [open, setOpen] = useState(false), [code, setCode] = useState<string | null>(null), close = () => { setOpen(false); setCode(null); clear(); };
  return (
    <><Btn onClick={() => setOpen(true)}><FileText aria-hidden className="size-4" />{t('dossier.generate')}</Btn>
      <Dialog title={t(code ? 'dossier.ready' : 'dossier.generate')} open={open} onClose={close}>{code ? <><p>{t('dossier.codeText')}</p><p className="font-bold">{t('dossier.code')}</p><code className="block break-all rounded-md border border-line p-3 text-sm">{code}</code><div className="flex justify-end"><Btn onClick={close}>{t('ui.close')}</Btn></div></>
        : <><p>{t('dossier.before')}</p><Note tone="warn">{t('dossier.beforeNames')}</Note><ErrorNote error={error} /><div className="flex justify-end"><Btn kind="primary" disabled={busy} onClick={() => void run(async () => { setCode(await exportFile(path, { locale })); }, t('ui.exported'))}>{t('dossier.generate')}</Btn></div></>}</Dialog></>
  );
}
interface Result { ok: boolean; number: string | null; at: string | null; by: string | null }
export function DossierCheckPage() {
  const { t, time } = useI18n(), { run, busy, error } = useAction(), [r, setR] = useState<Result | null>(null), [name, setName] = useState('');
  const check = (f: File) => { setR(null); setName(f.name); return run(async () => { setR(await api.file<Result>('/dossiers/check', f, 'application/pdf')); }); };
  return (
    <Page title={t('dossier.checkTitle')} intro={t('dossier.checkIntro')} back={{ to: '/inventario', label: t('module.inventory') }}>
      <section className="card flex flex-col gap-4"><label className="flex flex-col gap-1.5"><span className="font-bold">{t('dossier.file')}</span><input type="file" accept=".pdf,application/pdf" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) void check(f); e.target.value = ''; }} className="input" /></label>{name && <p className="break-words text-sm">{t('import.selected', { name })}</p>}<ErrorNote error={error} />
        {r && <Note tone={r.ok ? 'ok' : 'error'} role={r.ok ? 'status' : 'alert'}><b className="block">{t(r.ok ? 'dossier.same' : 'dossier.different')}</b>{r.ok ? t('dossier.sameText', { number: r.number ?? '', at: time(r.at), by: r.by ?? t('ui.unknown') }) : t('dossier.differentText')}</Note>}</section></Page>
  );
}
