/** Módulos com nível de permissão (seção 6 da especificação). */
export const MODULES = ['dashboard', 'inventory', 'lookup', 'dpia', 'requests', 'admin', 'audit'] as const;
export type ModuleKey = (typeof MODULES)[number];

/** Módulos só de consulta: não existe o que editar neles, e o nível nunca passa de 1. */
export const VIEW_ONLY_MODULES: readonly ModuleKey[] = ['dashboard', 'lookup', 'audit'];
export const maxLevel = (m: ModuleKey): 1 | 2 => (VIEW_ONLY_MODULES.includes(m) ? 1 : 2);

export const LEVELS = { none: 0, view: 1, edit: 2 } as const;
export type LevelName = keyof typeof LEVELS;

export const CAPABILITIES = ['reviewInventory', 'approveDpia', 'analyzeRisk', 'acceptRisk', 'export'] as const;
export type Capability = (typeof CAPABILITIES)[number];
/** Permissões de decisão e o módulo de que cada uma depende. O administrador nunca tem nenhuma delas. */
export const DECISION_MODULE = { reviewInventory: 'inventory', approveDpia: 'dpia', analyzeRisk: 'dpia', acceptRisk: 'dpia' } as const satisfies Partial<Record<Capability, ModuleKey>>;
export const DECISIONS = Object.keys(DECISION_MODULE) as (keyof typeof DECISION_MODULE)[];

/** Listas editáveis. Nascem vazias: o conteúdo é cadastrado ou importado pelo administrador. */
export const LIST_KEYS = [
  'personalData', 'sensitiveData', 'subjects', 'purposes', 'legalBases', 'sources', 'systems', 'sharing', 'controls',
  'locations', 'accessMeans', 'nonEssentialReasons', 'retentionInventory', 'retentionDpia', 'volumes', 'risks', 'impacts',
  'requestNatures', 'requestChannels',
] as const;
export type ListKey = (typeof LIST_KEYS)[number];

/** Marcadores ligam uma regra do sistema a um item, sem depender do texto (que pode ser renomeado). */
export const MARKERS = {
  noSharing: 'sharing',
  minors: 'subjects',
  brazil: 'locations',
  legitimateInterest: 'legalBases',
} as const satisfies Record<string, ListKey>;
export type Marker = keyof typeof MARKERS;

export const FIELD_MODULES = ['inventory', 'dpia', 'requests'] as const;
export type FieldModule = (typeof FIELD_MODULES)[number];

/** Garantias que autorizam a transferência internacional (LGPD, art. 33, e Resolução CD/ANPD nº 19/2024). */
export const MECHANISMS = ['RECOGNIZED', 'STANDARD_CLAUSES', 'SPECIFIC_CLAUSES', 'GROUP_RULES', 'CONSENT', 'OTHER', 'UNKNOWN'] as const;
export type Mechanism = (typeof MECHANISMS)[number];
/** Garantias que dependem de contrato ou norma escrita: a referência é obrigatória. */
export const CONTRACT_MECHANISMS: readonly Mechanism[] = ['STANDARD_CLAUSES', 'SPECIFIC_CLAUSES', 'GROUP_RULES'];

/** `text`: só nome e ajuda editáveis. O valor fica em outro lugar, e a regra é própria. */
interface FieldDef { key: string; step: number; list?: ListKey; required: boolean; locked: boolean; text?: true }
const f = (key: string, step: number, required: boolean, locked = false, list?: ListKey): FieldDef => ({ key, step, required, locked, ...(list ? { list } : {}) });
const words = (key: string, step: number, required = false): FieldDef => ({ key, step, required, locked: true, text: true });

/** Campos padrão. `locked` não pode ser ocultado nem deixar de ser obrigatório (seção 14.1). Etapa -1: cabeçalho. */
export const FIELDS: Record<FieldModule, readonly FieldDef[]> = {
  inventory: [
    f('name', -1, true, true), f('description', -1, true, true),
    f('personalData', 0, true, true, 'personalData'), f('sensitiveData', 0, false, false, 'sensitiveData'), f('subjects', 0, true, false, 'subjects'),
    f('role', 1, true), f('purposes', 1, true, false, 'purposes'), f('essential', 1, true),
    f('nonEssentialData', 1, false, false), f('nonEssentialReasons', 1, true, false, 'nonEssentialReasons'), f('legalBases', 1, true, false, 'legalBases'),
    f('sources', 2, false, false, 'sources'), f('systems', 2, false, false, 'systems'), f('locations', 2, false, false, 'locations'),
    words('transfers', 2), words('transferCountry', 2, true), words('transferMechanism', 2, true), ...MECHANISMS.map((m) => words(`mechanism.${m}`, 2)), words('transferContract', 2), words('transferExplanation', 2),
    f('sharing', 3, false, false, 'sharing'), f('accessMeans', 3, false, false, 'accessMeans'),
    f('retention', 4, false, false, 'retentionInventory'), f('disposal', 4, false), f('controls', 4, false, false, 'controls'),
    f('encryption', 4, false), f('dpiaNeed', 4, false),
  ],
  dpia: [
    f('processName', 0, true, true), f('activityName', 0, true, true), f('startDate', 0, true, true),
    f('personalData', 1, true, false, 'personalData'), f('sensitiveData', 1, false, false, 'sensitiveData'),
    f('subjects', 1, true, false, 'subjects'), f('volume', 1, true, false, 'volumes'),
    f('role', 2, true), f('purposes', 2, true, false, 'purposes'),
    f('legalBasis', 3, true, false, 'legalBases'), f('sharing', 3, true, false, 'sharing'), f('retention', 3, true, false, 'retentionDpia'),
    f('internationalTransfer', 3, true), f('allDataNecessary', 3, true),
    f('risks', 4, true, false, 'risks'), f('impacts', 4, true, false, 'impacts'), f('inherentRisk', 4, true, true),
    f('controls', 5, false, false, 'controls'), f('plannedControls', 5, false, false, 'controls'),
    f('residualRisk', 6, true, true), f('justification', 6, true, true),
  ],
  requests: [
    f('holderName', 0, true, true), f('holderEmail', 0, true, true), f('link', 0, true, true, 'subjects'), f('nature', 0, true, true, 'requestNatures'),
    f('channel', 0, true, true, 'requestChannels'), f('receivedAt', 0, true, true), f('description', 0, true, true),
    f('evidenceRef', 0, false, true),
  ],
};
export const STEP_COUNT: Record<FieldModule, number> = { inventory: 5, dpia: 7, requests: 1 };

export const ACTIVITY_OPTION_FIELDS = [
  'personalData', 'sensitiveData', 'subjects', 'purposes', 'nonEssentialData', 'nonEssentialReasons', 'legalBases', 'sources',
  'systems', 'locations', 'sharing', 'accessMeans', 'retention', 'controls',
] as const;
export type ActivityOptionField = (typeof ACTIVITY_OPTION_FIELDS)[number];

export const DPIA_OPTION_FIELDS = [
  'personalData', 'sensitiveData', 'subjects', 'volume', 'purposes', 'legalBasis', 'sharing', 'retention', 'risks', 'impacts',
  'controls', 'plannedControls',
] as const;
export type DpiaOptionField = (typeof DPIA_OPTION_FIELDS)[number];
/** Campos do DPIA que aceitam um único item. */
export const DPIA_SINGLE_FIELDS: readonly DpiaOptionField[] = ['volume', 'retention'];
/** Campos do DPIA que só aceitam item da lista, sem sugestão. */
export const DPIA_LISTED_FIELDS: readonly DpiaOptionField[] = ['volume', 'legalBasis', 'retention'];

export const listOfField = (module: FieldModule, key: string): ListKey | undefined => FIELDS[module].find((x) => x.key === key)?.list;

export const ACTIVITY_STATUS = ['PENDING', 'REVIEWED', 'RETURNED'] as const;
export type ActivityStatus = (typeof ACTIVITY_STATUS)[number];
/** Situação exibida: a vencida é calculada pela data da revisão. */
export type ActivityDisplayStatus = ActivityStatus | 'EXPIRED';
export const DPIA_STATUS = ['DRAFT', 'PENDING', 'RISK_ANALYSIS', 'RISK_ACCEPTANCE', 'APPROVED', 'ACCEPTED', 'RETURNED', 'CANCELED'] as const;
export type DpiaStatus = (typeof DPIA_STATUS)[number];
/** Situação exibida: o aceite vencido é calculado pela data de reavaliação. */
export type DpiaDisplayStatus = DpiaStatus | 'ACCEPTANCE_EXPIRED';
/** Filtros da lista que dependem de data ou da configuração, e não só da situação gravada. */
export const DPIA_FILTERS = [...DPIA_STATUS, 'ACCEPTANCE_EXPIRED', 'ACCEPTANCE_DUE', 'NO_ACCEPTANCE'] as const;
/** Em decisão ou cancelado: não pode ser editado. */
export const DPIA_LOCKED: readonly string[] = ['PENDING', 'RISK_ANALYSIS', 'RISK_ACCEPTANCE', 'CANCELED'];
/** Fluxo concluído: a próxima edição cria uma nova versão. */
export const DPIA_DONE: readonly string[] = ['APPROVED', 'ACCEPTED'];
/** Dias antes da reavaliação em que o aceite aparece como a vencer. */
export const ACCEPTANCE_WARNING_DAYS = 30;
/** Tamanho mínimo do parecer e das justificativas do aceite de risco. */
export const OPINION_MIN = 20;
/** Dias sem alteração para o rascunho de DPIA aparecer como parado. */
export const DRAFT_STALLED_DAYS = 15;
export const REQUEST_STATUS = ['RECEIVED', 'IN_ANALYSIS', 'ANSWERED', 'CLOSED'] as const;
export type RequestStatus = (typeof REQUEST_STATUS)[number];
export const OPEN_REQUEST_STATUS: readonly RequestStatus[] = ['RECEIVED', 'IN_ANALYSIS'];

export const LOOKUP_DIMENSIONS = ['personalData', 'sensitiveData', 'systems', 'legalBases', 'sources', 'subjects', 'sharing', 'locations'] as const;
export type LookupDimension = (typeof LOOKUP_DIMENSIONS)[number];
/** Colunas da transferência internacional, que não são lista. */
export type LookupColumn = ActivityOptionField | 'transferMechanism' | 'transferContract';
/** Resumos e colunas por dimensão (seção 11). */
export const LOOKUP: Record<LookupDimension, { summaries: ActivityOptionField[]; columns: LookupColumn[] }> = {
  personalData: { summaries: ['systems', 'sources'], columns: ['systems', 'sources', 'legalBases', 'retention'] },
  sensitiveData: { summaries: ['systems', 'legalBases'], columns: ['systems', 'sources', 'legalBases', 'retention'] },
  systems: { summaries: ['personalData', 'sensitiveData'], columns: ['personalData', 'sensitiveData', 'legalBases', 'retention'] },
  legalBases: { summaries: ['personalData', 'sensitiveData'], columns: ['personalData', 'sensitiveData', 'purposes', 'retention'] },
  sources: { summaries: ['personalData', 'systems'], columns: ['personalData', 'systems', 'legalBases'] },
  subjects: { summaries: ['systems', 'personalData'], columns: ['personalData', 'systems', 'legalBases', 'retention'] },
  sharing: { summaries: ['personalData', 'sensitiveData'], columns: ['personalData', 'sensitiveData', 'legalBases'] },
  locations: { summaries: ['personalData', 'systems'], columns: ['transferMechanism', 'transferContract', 'personalData', 'systems'] },
};

export const NOTIFICATION_TYPES = ['requestDue', 'dpiaPending', 'riskAnalysis', 'riskAcceptance', 'acceptanceDue', 'dpiaDraft', 'dpiaDivergence', 'transferUnknown', 'returned', 'reviewDue', 'certificateDue', 'riskNoAcceptor', 'rootUsed', 'auditChain', 'securityAlert', 'siemFailed', 'mailFailed', 'mailCertificate'] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const SIEM_FORMATS = ['LEEF', 'CEF', 'JSON'] as const;
export type SiemFormat = (typeof SIEM_FORMATS)[number];
/** Destinos conhecidos. `format` nulo: a pessoa escolhe. `secrets`: quantas chaves o destino exige. */
export const SIEM_TARGETS = {
  QRADAR: { transport: 'syslog', format: 'LEEF', secrets: 0 }, SENTINEL: { transport: 'syslog', format: 'CEF', secrets: 0 },
  SPLUNK: { transport: 'https', format: 'JSON', secrets: 1 }, GOOGLE: { transport: 'https', format: 'JSON', secrets: 2 },
  SYSLOG: { transport: 'syslog', format: null, secrets: 0 }, HTTPS: { transport: 'https', format: 'JSON', secrets: 1 },
} as const satisfies Record<string, { transport: 'syslog' | 'https'; format: SiemFormat | null; secrets: number }>;
export type SiemTarget = keyof typeof SIEM_TARGETS;
/** Motivos de falha no envio. O erro técnico não sai do servidor. */
export const SIEM_FAILURES = ['DNS', 'ADDRESS', 'CONNECT', 'TIMEOUT', 'CERTIFICATE', 'AUTH', 'REJECTED'] as const;
export type SiemFailure = (typeof SIEM_FAILURES)[number];

/** Avisos que também saem por e-mail (ADR 0022). */
export const MAIL_TYPES = ['requestDue', 'dpiaPending', 'riskAnalysis', 'riskAcceptance', 'acceptanceDue', 'returned', 'reviewDue', 'dpiaDraft'] as const;
export type MailType = (typeof MAIL_TYPES)[number];
export const MAIL_STATUS = ['QUEUED', 'SENDING', 'SENT', 'SIMULATED', 'FAILED', 'REFUSED', 'CANCELED'] as const;
export type MailStatus = (typeof MAIL_STATUS)[number];
export const MAIL_FAILURES = ['AUTH', 'DENIED', 'REJECTED', 'BUSY', 'CONNECT', 'TIMEOUT', 'INTERRUPTED', 'DOMAIN', 'NO_ADDRESS'] as const;
export type MailFailure = (typeof MAIL_FAILURES)[number];

export const PAGE_SIZE = 10;
