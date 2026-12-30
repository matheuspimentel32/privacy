import { CONTRACT_MECHANISMS, FIELDS, type Mechanism, OPINION_MIN, STEP_COUNT, type ActivityDisplayStatus, type ActivityStatus, type FieldModule } from './constants.js';
import { fold } from './csv.js';
import { addDays, daysBetween } from './dates.js';
import { containsHolderData } from './pii.js';
import { isPosition, residualAllowed } from './risk.js';
import type { ActivityInput, CustomValues, DpiaInput, OptionInput, Parameters } from './schemas.js';

export interface FieldSetting { visible: boolean; required: boolean; label: string | null; help: string | null }
export interface CustomFieldDef { id: number; module: FieldModule; step: number; name: string; type: 'TEXT' | 'SINGLE' | 'MULTI'; required: boolean; active: boolean }
export interface FormConfig { fields: Record<string, FieldSetting>; custom: CustomFieldDef[] }
export interface Missing { step: number; field: string; code: 'REQUIRED' | 'TOO_SHORT' | 'INVALID' | 'NOT_RECOGNIZED' | 'HOLDER_DATA' }

const empty = (v: unknown): boolean => v === null || v === undefined || (typeof v === 'string' ? !v.trim() : Array.isArray(v) && !v.length);
export function defaultFields(module: FieldModule): Record<string, FieldSetting> {
  return Object.fromEntries(FIELDS[module].map((d) => [d.key, { visible: true, required: d.required, label: null, help: null }]));
}
const mustFill = (cfg: FormConfig, key: string): boolean => { const c = cfg.fields[key]; return !!c && c.visible && c.required; };
function customMissing(cfg: FormConfig, custom: CustomValues): Missing[] {
  return cfg.custom.filter((c) => c.active && c.required && empty(custom[String(c.id)])).map((c) => ({ step: c.step, field: `custom:${c.id}`, code: 'REQUIRED' }));
}

/** Pendências da ficha de atividade (seção 10.2). As mesmas regras valem na tela e no servidor. */
export function activityMissing(a: ActivityInput, cfg: FormConfig): Missing[] {
  const o = a.options, has = o.personalData.length + o.sensitiveData.length > 0;
  const out: Missing[] = [];
  const need = (field: string, bad: boolean) => { if (bad) out.push({ step: FIELDS.inventory.find((x) => x.key === field)?.step ?? -1, field, code: 'REQUIRED' }); };
  need('name', empty(a.name)); need('description', empty(a.description));
  need('personalData', !has && !a.noPersonalData);
  if (has && a.noPersonalData) out.push({ step: 0, field: 'personalData', code: 'INVALID' });
  const scalars: Record<string, unknown> = { role: a.role, essential: a.essential, disposal: a.disposal, encryption: a.encryption, dpiaNeed: a.dpiaNeed };
  const skip = new Set(['name', 'description', 'personalData', 'nonEssentialReasons', 'nonEssentialData']);
  for (const d of FIELDS.inventory) {
    if (d.text || skip.has(d.key) || !mustFill(cfg, d.key)) continue;
    // Sem dados pessoais, os campos sobre o tratamento não se aplicam.
    if (!has && a.noPersonalData) continue;
    need(d.key, d.key in scalars ? empty(scalars[d.key]) : empty(o[d.key as keyof typeof o]));
  }
  if (a.essential === false && has) {
    need('nonEssentialReasons', cfg.fields.nonEssentialReasons?.visible !== false && !o.nonEssentialReasons.length);
    need('nonEssentialData', mustFill(cfg, 'nonEssentialData') && !o.nonEssentialData.length);
  }
  return [...out, ...customMissing(cfg, a.custom)];
}

/** Identifica o país na tela e no servidor, inclusive o digitado que ainda não está na lista. */
export const countryKey = (c: OptionInput): string => ('id' in c ? `i${c.id}` : `t${fold(c.text)}`);
export interface TransferRow { mechanism: Mechanism | null; contractRef: string; explanation: string }
/**
 * Regras da transferência internacional: cada país fora do Brasil precisa de garantia.
 * O campo sai como `transfer:país:campo`, para o erro aparecer na linha certa.
 */
export function transferMissing(countries: { key: string; recognized: boolean }[], rows: ReadonlyMap<string, TransferRow>): Missing[] {
  return countries.flatMap(({ key, recognized }) => {
    const r = rows.get(key), out: Missing[] = [], add = (field: keyof TransferRow, code: Missing['code']) => out.push({ step: 2, field: `transfer:${key}:${field}`, code });
    if (!r?.mechanism) add('mechanism', 'REQUIRED');
    // O reconhecimento vem do cadastro, que o administrador mantém. Nenhum país fica no código.
    else if (r.mechanism === 'RECOGNIZED' && !recognized) add('mechanism', 'NOT_RECOGNIZED');
    if (r?.mechanism && CONTRACT_MECHANISMS.includes(r.mechanism) && !r.contractRef.trim()) add('contractRef', 'REQUIRED');
    if (r?.mechanism === 'OTHER' && r.explanation.trim().length < OPINION_MIN) add('explanation', 'TOO_SHORT');
    for (const f of ['contractRef', 'explanation'] as const) if (r && containsHolderData(r[f])) add(f, 'HOLDER_DATA');
    return out;
  });
}

/** Pendências do DPIA por etapa (seção 12.2). */
export function dpiaMissing(d: DpiaInput, cfg: FormConfig, todayDay: string): Missing[] {
  const o = d.options, out: Missing[] = [];
  const step = (k: string) => FIELDS.dpia.find((x) => x.key === k)?.step ?? 0;
  const add = (field: string, code: Missing['code'] = 'REQUIRED') => out.push({ step: step(field), field, code });
  if (empty(d.processName)) add('processName');
  if (empty(d.activityName)) add('activityName');
  if (empty(d.startDate)) add('startDate'); else if (d.startDate > todayDay) add('startDate', 'INVALID');
  if (mustFill(cfg, 'personalData') && !o.personalData.length && !o.sensitiveData.length) add('personalData');
  const scalars: Record<string, unknown> = { role: d.role, internationalTransfer: d.internationalTransfer, allDataNecessary: d.allDataNecessary };
  const done = new Set(['processName', 'activityName', 'startDate', 'personalData', 'inherentRisk', 'residualRisk', 'justification']);
  for (const def of FIELDS.dpia) {
    if (done.has(def.key) || !mustFill(cfg, def.key)) continue;
    if (def.key in scalars ? empty(scalars[def.key]) : empty(o[def.key as keyof typeof o])) add(def.key);
  }
  if (!isPosition(d.inherent)) add('inherentRisk');
  if (o.controls.some((c) => o.plannedControls.some((p) => ('id' in c && 'id' in p ? c.id === p.id : 'text' in c && 'text' in p && c.text.toLowerCase() === p.text.toLowerCase())))) add('plannedControls', 'INVALID');
  if (!isPosition(d.residual)) add('residualRisk'); else if (!residualAllowed(d.inherent, o.controls.length, d.residual)) add('residualRisk', 'INVALID');
  if (d.justification.trim().length < 20) add('justification', 'TOO_SHORT');
  return [...out, ...customMissing(cfg, d.custom)].filter((m) => m.step < STEP_COUNT.dpia);
}

export type ReviewCycle = Pick<Parameters['deadlines'], 'reviewValidityDays' | 'reviewCycleStart'>;
/**
 * Último dia de validade de uma revisão. Sem data de ciclo, conta os dias a partir da própria revisão.
 * Com data de ciclo, todas vencem na véspera do ciclo seguinte, que se repete a cada `reviewValidityDays`.
 */
export function reviewValidUntil(reviewedDay: string, c: ReviewCycle): string {
  if (!c.reviewCycleStart) return addDays(reviewedDay, c.reviewValidityDays);
  const next = Math.floor(daysBetween(c.reviewCycleStart, reviewedDay) / c.reviewValidityDays) + 1;
  return addDays(c.reviewCycleStart, next * c.reviewValidityDays - 1);
}
export function activityDisplayStatus(status: ActivityStatus, reviewedDay: string | null, todayDay: string, cycle: ReviewCycle): ActivityDisplayStatus {
  return status === 'REVIEWED' && reviewedDay && todayDay > reviewValidUntil(reviewedDay, cycle) ? 'EXPIRED' : status;
}
