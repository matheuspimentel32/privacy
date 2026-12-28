import { api } from '../../lib/api.js';
import { BrandMark, LOGO_TYPES, logoUrl, pngBlob, type Slot, toPng, useBrand } from '../../lib/brand.js';
import { useDraft } from '../../lib/hooks.js';
import { useI18n } from '../../lib/i18n.js';
import { Page } from '../../ui/data.js';
import { ErrorNote, Note, useAction, useFeedback } from '../../ui/feedback.js';
import { Btn, Check } from '../../ui/form.js';
import { back, ReauthBar, useCanEdit } from './common.js';

/** A imagem nos dois lugares em que aparece: sobre o azul do menu e sobre o branco da entrada ou da aba. */
function Preview({ slot, src, dark }: { slot: Slot; src: string; dark: boolean }) {
  const { t } = useI18n(), places = slot === 'logo' ? ([['brand.inMenu', 'bg-navy text-white'], ['brand.inLogin', 'bg-surface']] as const) : ([['brand.inMenu', 'bg-navy text-white'], ['brand.inTab', 'bg-surface']] as const);
  return <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">{places.map(([k, tone], i) => <div key={k}><dt className="mb-1 text-sm text-muted">{t(k)}</dt><dd className={`flex min-h-24 items-center rounded-lg border border-line p-4 ${tone}`}>{slot === 'logo' ? <BrandMark src={src} dark={dark} /> : <img src={src} alt={t('brand.symbol.title')} className={`object-contain ${i ? 'size-6' : `size-10 ${dark ? '' : 'rounded bg-white p-0.5'}`}`} />}</dd></div>)}</dl>;
}
function SlotCard({ slot }: { slot: Slot }) {
  const { t } = useI18n(), edit = useCanEdit(), { [slot]: current, reload } = useBrand(), { run, busy, error } = useAction(), { confirm } = useFeedback(), [d, set, draft] = useDraft<{ png: string; dark: boolean } | null>(`brand.${slot}`, () => null);
  const pick = (f: File) => run(async () => { set({ png: await toPng(f), dark: slot === 'symbol' }); });
  const done = async () => { draft.clean(); set(null); draft.clean(); await reload(); };
  const save = async () => { if (d && (await run(() => api.image(`/admin/brand/${slot}?dark=${d.dark}`, pngBlob(d.png)), t(`brand.${slot}.saved`)))) await done(); };
  const remove = async () => { if ((await confirm({ title: t(`brand.${slot}.remove`), text: t(`brand.${slot}.removeText`), action: t(`brand.${slot}.remove`), danger: true })) && (await run(() => api.del(`/admin/brand/${slot}`), t(`brand.${slot}.removed`)))) await done(); };
  return (
    <section className="card flex flex-col gap-4"><div><h2>{t(`brand.${slot}.title`)}</h2><p className="text-muted">{t(`brand.${slot}.text`)}</p></div><ErrorNote error={error} />
      {current ? <Preview slot={slot} src={logoUrl(current, slot)} dark={current.dark} /> : <p>{t(`brand.${slot}.none`)}</p>}
      {edit && <label className="flex flex-col gap-1.5"><span className="font-bold text-navy">{t(`brand.${slot}.file`)}</span><span className="text-sm text-muted">{t('brand.hint')}</span><input type="file" accept={LOGO_TYPES} disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f); e.target.value = ''; }} className="input file:mr-3 file:min-h-8 file:rounded file:border-0 file:bg-navy file:px-3 file:text-white" /></label>}
      {edit && d && <>{draft.restored && <Note tone="ok" role="status">{t('draft.restored')}</Note>}<h3>{t('brand.preview')}</h3><Preview slot={slot} src={d.png} dark={d.dark} /><Check checked={d.dark} onChange={(dark) => set({ ...d, dark })}>{t(`brand.${slot}.dark`)}</Check>
        <div className="flex flex-wrap gap-2"><Btn kind="primary" disabled={busy} onClick={() => void save()}>{t(`brand.${slot}.save`)}</Btn><Btn disabled={busy} onClick={() => { set(null); draft.clean(); }}>{t('ui.cancel')}</Btn></div></>}
      {edit && current && !d && <div><Btn kind="danger" disabled={busy} onClick={() => void remove()}>{t(`brand.${slot}.remove`)}</Btn></div>}</section>
  );
}
export function BrandPage() {
  const { t } = useI18n();
  return <Page title={t('admin.brand')} intro={t('brand.intro')} back={back(t('module.admin'))}><ReauthBar /><SlotCard slot="logo" /><SlotCard slot="symbol" /></Page>;
}
