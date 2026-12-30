import { CONTRACT_MECHANISMS, countryKey, type FormConfig, type Mechanism, MECHANISMS, type TransferRow } from '@csd/shared';
import type { Issue } from '../lib/api.js';
import { useI18n } from '../lib/i18n.js';
import { issueOf, Note } from '../ui/feedback.js';
import { Area, Choice, type Chosen, Field, type Option, Text } from '../ui/form.js';
import { helpOf, labelOf } from './shared-form.js';

export interface Transfer { country: string; mechanism: Mechanism; contractRef: string; explanation: string }
export interface TransferGap { country: string; kind: 'MISSING' | 'UNKNOWN' | 'REVOKED' }
export type TransferState = Record<string, TransferRow>;
export interface Country { key: string; name: string; ref: Chosen; item: Option | undefined }
const none: TransferRow = { mechanism: null, contractRef: '', explanation: '' };

/** Países fora do Brasil escolhidos em "Localização geográfica". Cada um pede uma garantia. */
export const countriesOf = (locations: Chosen[], list: Option[]): Country[] => locations.filter((l) => !('id' in l) || l.marker !== 'brazil').map((l) => ({ key: countryKey(l), name: l.name, ref: l, item: 'id' in l ? list.find((o) => o.id === l.id) : undefined }));
const listOf = (l: TransferGap[], kind: TransferGap['kind']): string => l.filter((g) => g.kind === kind).map((g) => g.country).join(', ');

/** Uma linha por país. As explicações ficam sempre à vista, e o contrato é só uma referência em texto. */
export function TransferBlock({ cfg, countries, value, onChange, issues }: { cfg: FormConfig; countries: Country[]; value: TransferState; onChange(v: TransferState): void; issues: Issue[] }) {
  const { t, day } = useI18n(), name = (k: string) => labelOf(t, cfg, 'inventory', k), help = (k: string) => helpOf(t, cfg, 'inventory', k);
  if (!countries.length) return null;
  return (
    <section className="flex flex-col gap-4 rounded-lg border border-line border-l-4 border-l-brand p-4"><h3>{name('transfers')}</h3><p className="whitespace-pre-line">{help('transfers')}</p>
      {countries.map((c) => {
        const r = value[c.key] ?? none, put = (o: Partial<TransferRow>) => onChange({ ...value, [c.key]: { ...r, ...o } }), err = (f: keyof TransferRow) => issueOf(t, issues, `transfer:${c.key}:${f}`), needs = !!r.mechanism && CONTRACT_MECHANISMS.includes(r.mechanism);
        return (
          <div key={c.key} role="group" aria-label={c.name} className="flex flex-col gap-4 border-t border-line pt-4">
            <div><p className="text-sm text-muted">{name('transferCountry')}</p><p className="break-words text-lg font-bold">{c.name}</p><p className="text-sm text-muted">{help('transferCountry')}</p></div>
            <Field group label={name('transferMechanism')} hint={help('transferMechanism')} required error={err('mechanism')}>{() => <Choice wide value={r.mechanism} onChange={(mechanism) => put({ mechanism })} options={MECHANISMS.map((m) => ({ value: m, label: name(`mechanism.${m}`), help: help(`mechanism.${m}`) ?? '' }))} />}</Field>
            {r.mechanism === 'RECOGNIZED' && c.item?.recognition && <Note><b>{t('transfer.recognized', { rule: c.item.recognition, day: day(c.item.recognizedOn ?? null) })}</b> {c.item.description}</Note>}
            {r.mechanism === 'OTHER' && <Field label={name('transferExplanation')} hint={help('transferExplanation')} required error={err('explanation')}>{(p) => <Area {...p} value={r.explanation} max={600} rows={3} onChange={(explanation) => put({ explanation })} />}</Field>}
            <Field label={name('transferContract')} required={needs} hint={<>{help('transferContract')} {t('transfer.contractExample')}{r.mechanism && !needs && ` ${t('transfer.optional')}`}</>} error={err('contractRef')}>{(p) => <Text {...p} value={r.contractRef} max={200} onChange={(contractRef) => put({ contractRef })} />}</Field>
          </div>
        );
      })}
    </section>
  );
}
/** O que falta na transferência. A atividade antiga continua válida, com a pendência à vista. */
export function TransferPending({ gaps }: { gaps: TransferGap[] }) {
  const { t } = useI18n(), missing = listOf(gaps, 'MISSING'), unknown = listOf(gaps, 'UNKNOWN'), revoked = listOf(gaps, 'REVOKED');
  if (!gaps.length) return null;
  return <Note tone="warn"><b>{t('transfer.pending')}.</b>{missing && ` ${t('transfer.pendingText', { countries: missing })}`}{unknown && ` ${t('transfer.unknownText', { countries: unknown })}`}{revoked && ` ${t('transfer.revokedText', { countries: revoked })}`}</Note>;
}
/** Leitura, na atividade e no DPIA. `cfg` traz os nomes que o administrador mudou no inventário. */
export function TransferFacts({ rows, cfg, note }: { rows: Transfer[]; cfg?: FormConfig | undefined; note?: string }) {
  const { t } = useI18n(), name = (k: string) => labelOf(t, cfg ?? { fields: {}, custom: [] }, 'inventory', k);
  if (!rows.length) return null;
  return (
    <div className="mt-4 flex flex-col gap-3 border-t border-line pt-3"><h3>{t('field.dpia.transfers')}</h3>{note && <p className="text-sm text-muted">{note}</p>}
      <ul className="flex flex-col gap-3">{rows.map((r) => <li key={r.country} className="border-l-2 border-line pl-3"><b className="break-words">{r.country}</b><span className="block">{name(`mechanism.${r.mechanism}`)}</span>{r.explanation && <span className="block whitespace-pre-wrap break-words">{r.explanation}</span>}{r.contractRef && <span className="block break-words text-sm text-muted">{name('transferContract')}: {r.contractRef}</span>}</li>)}</ul></div>
  );
}
