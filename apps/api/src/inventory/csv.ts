import type { ActivityOptionField } from '@csd/shared';
import type { ActivityRecord } from './reader.js';
import { formatDay, joinCells, type Mechanism, MECHANISMS, translate } from '@csd/shared';

/** Colunas da seção 10.5, na ordem. O arquivo exportado também serve para importar. */
export const COLUMNS = ['ID', 'Departamento', 'Processo', 'Atividade', 'Descrição', 'Situação', 'Última revisão', 'Papel', 'Finalidade', 'Dados pessoais', 'Dados sensíveis', 'Titulares', 'Base legal',
  'Origem', 'Sistemas', 'Compartilhado com', 'Retenção', 'Descarte', 'Criptografia', 'Controles', 'DPIA', 'Essencial', 'Dados não essenciais', 'Justificativa', 'Localização', 'Acesso do titular',
  'País da transferência', 'Garantia da transferência', 'Contrato da transferência', 'Explicação da transferência'] as const;
/** Um valor por país, na mesma ordem em todas as colunas. */
export const TRANSFER = ['País da transferência', 'Garantia da transferência', 'Contrato da transferência', 'Explicação da transferência'] as const;
export const MECHANISM = Object.fromEntries(MECHANISMS.map((m) => [m, translate('pt-BR', `field.inventory.mechanism.${m}`)])) as Record<Mechanism, string>;
export const MULTI: Partial<Record<(typeof COLUMNS)[number], ActivityOptionField>> = {
  Finalidade: 'purposes', 'Dados pessoais': 'personalData', 'Dados sensíveis': 'sensitiveData', Titulares: 'subjects', 'Base legal': 'legalBases', Origem: 'sources', Sistemas: 'systems',
  'Compartilhado com': 'sharing', Retenção: 'retention', Controles: 'controls', 'Dados não essenciais': 'nonEssentialData', Justificativa: 'nonEssentialReasons', Localização: 'locations', 'Acesso do titular': 'accessMeans',
};
export const NO_DATA = 'Não trata dados pessoais';
export const ROLE = { CONTROLLER: 'Controlador', OPERATOR: 'Operador' } as const;
export const DPIA_NEED = { TO_ASSESS: 'A avaliar', REQUIRED: 'Requer DPIA', NOT_REQUIRED: 'Não requer' } as const;
export const yesNo = (v: boolean | null): string => (v === null ? '' : v ? 'Sim' : 'Não');
export type CustomOf = { fieldId: number; text: string | null; item: { name: string } | null }[];
export const customCell = (v: CustomOf | undefined, fieldId: number): string => (v ?? []).filter((x) => x.fieldId === fieldId).map((x) => x.item?.name ?? x.text ?? '').join('; ');

export function toRow(a: ActivityRecord, custom: CustomOf | undefined, fields: { id: number }[]): string[] {
  const j = (f: ActivityOptionField) => a.options[f].map((i) => i.name).join('; ');
  const v: Record<(typeof COLUMNS)[number], string> = {
    ID: String(a.id), Departamento: a.departmentName, Processo: a.processName, Atividade: a.name, Descrição: a.description, Situação: translate('pt-BR', `status.activity.${a.displayStatus}`),
    'Última revisão': a.reviewedAt ? formatDay(a.reviewedAt) : '', Papel: a.role ? ROLE[a.role as 'CONTROLLER'] : '', Finalidade: j('purposes'), 'Dados pessoais': a.noPersonalData ? NO_DATA : j('personalData'),
    'Dados sensíveis': j('sensitiveData'), Titulares: j('subjects'), 'Base legal': j('legalBases'), Origem: j('sources'), Sistemas: j('systems'), 'Compartilhado com': j('sharing'), Retenção: j('retention'),
    Descarte: yesNo(a.disposal), Criptografia: yesNo(a.encryption), Controles: j('controls'), DPIA: DPIA_NEED[a.dpiaNeed as 'REQUIRED'], Essencial: yesNo(a.essential), 'Dados não essenciais': j('nonEssentialData'),
    Justificativa: j('nonEssentialReasons'), Localização: j('locations'), 'Acesso do titular': j('accessMeans'),
    'País da transferência': joinCells(a.transfers.map((t) => t.country)), 'Garantia da transferência': joinCells(a.transfers.map((t) => MECHANISM[t.mechanism])), 'Contrato da transferência': joinCells(a.transfers.map((t) => t.contractRef)), 'Explicação da transferência': joinCells(a.transfers.map((t) => t.explanation)),
  };
  return [...COLUMNS.map((c) => v[c]), ...fields.map((f) => customCell(custom, f.id))];
}
