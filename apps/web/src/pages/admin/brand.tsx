import { api } from '../../lib/api.js';
import { BrandMark, LOGO_TYPES, logoUrl, pngBlob, toPng, useBrand } from '../../lib/brand.js';
import { useDraft } from '../../lib/hooks.js';
import { useI18n } from '../../lib/i18n.js';
import { Page } from '../../ui/data.js';
import { ErrorNote, Note, useAction, useFeedback } from '../../ui/feedback.js';
import { Btn, Check } from '../../ui/form.js';
import { back, ReauthBar, useCanEdit } from './common.js';

/** O logotipo como aparece no menu, sobre azul, e na entrada, sobre branco. */
function Preview({ src, dark }: { src: string; dark: boolean }) {
  const { t } = useI18n();
  return <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">{([['brand.inMenu', 'bg-navy text-white'], ['brand.inLogin', 'bg-surface']] as const).map(([k, tone]) => <div key={k}><dt className="mb-1 text-sm text-muted">{t(k)}</dt><dd className={`flex min-h-24 items-center rounded-lg border border-line p-4 ${tone}`}><BrandMark src={src} dark={dark} /></dd></div>)}</dl>;
}
export function BrandPage() {
  const { t } = useI18n(), edit = useCanEdit(), { logo, reload } = useBrand(), { run, busy, error } = useAction(), { confirm } = useFeedback(), [d, set, draft] = useDraft<{ png: string; dark: boolean } | null>('brand', () => null);
  const pick = (f: File) => run(async () => { set({ png: await toPng(f), dark: false }); });
  const done = async () => { draft.clean(); set(null); draft.clean(); await reload(); };
  const save = async () => { if (d && (await run(() => api.image(`/admin/brand/logo?dark=${d.dark}`, pngBlob(d.png)), t('brand.saved')))) await done(); };
  const remove = async () => { if ((await confirm({ title: t('brand.remove'), text: t('brand.removeText'), action: t('brand.remove'), danger: true })) && (await run(() => api.del('/admin/brand/logo'), t('brand.removed')))) await done(); };
  return (
    <Page title={t('admin.brand')} intro={t('brand.intro')} back={back(t('module.admin'))}><ReauthBar /><ErrorNote error={error} />
      <section className="card flex flex-col gap-4"><h2>{t('brand.current')}</h2>{logo ? <Preview src={logoUrl(logo)} dark={logo.dark} /> : <p>{t('brand.none')}</p>}{edit && logo && <div><Btn kind="danger" disabled={busy} onClick={() => void remove()}>{t('brand.remove')}</Btn></div>}</section>
      {edit && <section className="card flex flex-col gap-4"><h2>{t(logo ? 'brand.replace' : 'brand.send')}</h2>
        <label className="flex flex-col gap-1.5"><span className="font-bold text-navy">{t('brand.file')}</span><span className="text-sm text-muted">{t('brand.hint')}</span><input type="file" accept={LOGO_TYPES} disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f); e.target.value = ''; }} className="input file:mr-3 file:min-h-8 file:rounded file:border-0 file:bg-navy file:px-3 file:text-white" /></label>
        {d && <>{draft.restored && <Note tone="ok" role="status">{t('draft.restored')}</Note>}<h3>{t('brand.preview')}</h3><Preview src={d.png} dark={d.dark} /><Check checked={d.dark} onChange={(dark) => set({ ...d, dark })}>{t('brand.dark')}</Check>
          <div className="flex flex-wrap gap-2"><Btn kind="primary" disabled={busy} onClick={() => void save()}>{t('brand.save')}</Btn><Btn disabled={busy} onClick={() => { set(null); draft.clean(); }}>{t('ui.cancel')}</Btn></div></>}</section>}
    </Page>
  );
}
