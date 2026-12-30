import { LOCALES } from './i18n/index.js';
import { z } from 'zod';
import {
  ACTIVITY_OPTION_FIELDS, CAPABILITIES, DPIA_OPTION_FIELDS, FIELD_MODULES, LIST_KEYS, LOOKUP_DIMENSIONS, MARKERS, MECHANISMS, MODULES, REQUEST_STATUS,
  ACTIVITY_STATUS, DPIA_FILTERS, MAIL_TYPES, SIEM_FORMATS, SIEM_TARGETS, type SiemTarget, type ActivityOptionField, type DpiaOptionField, type Marker,
} from './constants.js';
import { isDay } from './dates.js';

// Caracteres de controle nunca são aceitos; quebra de linha, só em texto longo.
const LINE = /^[^\u0000-\u001f\u007f]*$/;
const MULTI = /^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]*$/;
export const line = (max: number) => z.string().trim().max(max).regex(LINE);
export const text = (max: number) => z.string().trim().max(max).regex(MULTI);
export const id = z.number().int().positive().max(2_147_483_647);
/** Número recebido no endereço: só algarismos. Notação científica, sinal, espaço e hexadecimal são recusados. */
const digits = <T extends z.ZodType<number, number>>(n: T) => z.union([z.number(), z.string().regex(/^\d{1,10}$/).transform(Number)]).pipe(n);
export const idParam = digits(z.number().int().positive().max(2_147_483_647));
export const day = z.string().refine(isDay);
export const version = z.number().int().nonnegative();
export const guid = z.string().trim().toLowerCase().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const bool3 = z.boolean().nullable();

/** Item da lista (id) ou texto digitado, que entra como sugestão. */
export const optionInput = z.union([z.strictObject({ id }), z.strictObject({ text: line(120).min(1) })]);
export type OptionInput = z.infer<typeof optionInput>;
const options = z.array(optionInput).max(60);
const optionMap = <K extends string>(keys: readonly K[]) =>
  z.strictObject(Object.fromEntries(keys.map((k) => [k, options.default([])])) as unknown as Record<K, z.ZodDefault<typeof options>>);
export const customValues = z.record(z.string().regex(/^\d{1,9}$/), z.union([text(200), options])).default({});
export type CustomValues = Record<string, string | OptionInput[]>;

/** Um país fora do Brasil. O país é um dos escolhidos em "Localização geográfica". */
export const transferInput = z.strictObject({ country: optionInput, mechanism: z.enum(MECHANISMS).nullable().default(null), contractRef: line(200).default(''), explanation: text(600).default('') });
export type TransferInput = z.infer<typeof transferInput>;

export const activityInput = z.strictObject({
  departmentId: id,
  process: z.union([z.strictObject({ id }), z.strictObject({ name: line(80).min(1) })]),
  name: line(80), description: line(160),
  noPersonalData: z.boolean().default(false),
  role: z.enum(['CONTROLLER', 'OPERATOR']).nullable().default(null),
  essential: bool3.default(null), disposal: bool3.default(null), encryption: bool3.default(null),
  dpiaNeed: z.enum(['TO_ASSESS', 'REQUIRED', 'NOT_REQUIRED']).default('TO_ASSESS'),
  options: optionMap<ActivityOptionField>(ACTIVITY_OPTION_FIELDS),
  transfers: z.array(transferInput).max(60).default([]),
  custom: customValues,
  /** Pedida quando a mudança para "Não requer" cancela um rascunho de DPIA. */
  dpiaCancelReason: text(300).optional(),
  version: version.optional(),
});
export type ActivityInput = z.infer<typeof activityInput>;

const position = z.strictObject({ p: z.number().int().min(1).max(5), i: z.number().int().min(1).max(5) });
export const dpiaInput = z.strictObject({
  processName: line(80), activityName: line(100), startDate: z.union([z.literal(''), day]),
  role: z.enum(['CONTROLLER', 'OPERATOR']).nullable().default(null),
  internationalTransfer: bool3.default(null), allDataNecessary: bool3.default(null),
  inherent: position.nullable(), residual: position.nullable(),
  justification: text(600),
  options: optionMap<DpiaOptionField>(DPIA_OPTION_FIELDS),
  custom: customValues,
  /** Salva o rascunho incompleto. Sem isso, o conteúdo segue para aprovação. */
  draft: z.boolean().default(false),
  version: version.optional(),
});
export type DpiaInput = z.infer<typeof dpiaInput>;
export const dpiaCreate = z.strictObject({ activityId: id });
export const dpiaLink = z.strictObject({ activityId: id, replaceDraft: z.boolean().default(false), version });
export const dpiaDecision = z.strictObject({ action: z.enum(['approve', 'return']), position: position.optional(), opinion: text(600).default(''), version });
export const riskAnalysis = z.strictObject({ action: z.enum(['favorable', 'unfavorable']), opinion: text(600).default(''), conditions: text(600).default(''), version });
export const riskAcceptance = z.strictObject({ action: z.enum(['accept', 'refuse']), opinion: text(600).default(''), reassessOn: z.union([z.literal(''), day]).default(''), version });
export const reviewDecision = z.strictObject({ action: z.enum(['confirm', 'return']), note: text(300).default(''), version });

/** Só o necessário para responder ao titular. Documento não é aceito. */
const holder = { holderName: line(120).min(1), holderEmail: z.string().trim().max(254).pipe(z.email()) };
export const holderInput = z.strictObject({ ...holder, version });
export const requestInput = z.strictObject({
  ...holder, linkId: id, natureId: id, channelId: id, receivedAt: day,
  description: text(2000).min(1), evidenceRef: line(200).default(''), custom: customValues,
});
export type RequestInput = z.infer<typeof requestInput>;
export const interactionInput = z.strictObject({
  kind: z.enum(['COMPANY_REPLY', 'HOLDER_STATEMENT']), text: text(4000).min(1), evidenceRef: line(200).default(''), version,
});
export const versionOnly = z.strictObject({ version });

export const paging = { page: digits(z.number().int().min(1).max(10_000)).default(1), size: digits(z.number().int().min(1).max(100)).default(10) };
const q = line(120).default('');
export const inventoryQuery = z.strictObject({ q, status: z.enum(['pending', 'noDpia', 'transfer', ...ACTIVITY_STATUS, 'EXPIRED']).optional() });
export const lookupQuery = z.strictObject({ dimension: z.enum(LOOKUP_DIMENSIONS), itemId: idParam.optional(), ...paging });
export const DPIA_SORT = ['startDate', 'name', 'nature', 'inherent', 'residual', 'status', 'assessedAt'] as const;
const levelQ = digits(z.number().int().min(1).max(5)).optional();
export const dpiaQuery = z.strictObject({
  q, process: line(80).default(''), inherent: levelQ, residual: levelQ, highResidual: z.enum(['1']).optional(), status: z.enum(DPIA_FILTERS).optional(),
  nature: z.enum(['sensitive', 'personal']).optional(), sort: z.enum(DPIA_SORT).default('startDate'), dir: z.enum(['asc', 'desc']).default('desc'), ...paging,
});
export const requestQuery = z.strictObject({ filter: z.enum(['open', 'done', 'all']).default('open'), due: z.enum(['1']).optional(), status: z.enum(REQUEST_STATUS).optional(), ...paging });
export const formatQuery = z.enum(['csv', 'pdf']);

/* ---------- Administração ---------- */
export const listKey = z.enum(LIST_KEYS);
const marker = z.enum(Object.keys(MARKERS) as [Marker, ...Marker[]]).nullable();
export const optionItemInput = z.strictObject({
  name: line(120).min(1), description: text(600).default(''), descriptionSensitive: text(600).default(''),
  active: z.boolean().default(true), appliesCommon: z.boolean().default(false), appliesSensitive: z.boolean().default(false), marker: marker.default(null),
  /** País reconhecido pela ANPD: a norma e a data dela. */
  recognition: line(160).default(''), recognizedOn: z.union([z.literal(''), day]).default(''),
});
export type OptionItemInput = z.infer<typeof optionItemInput>;
export const optionItemUpdate = optionItemInput.extend({ version, confirm: z.boolean().default(false) });
export const reorderInput = z.strictObject({ ids: z.array(id).min(1).max(2000) });
export const bulkIds = z.strictObject({ ids: z.array(id).min(1).max(500) });
export const mergeInput = z.strictObject({ targetId: id });
export const departmentInput = z.strictObject({ name: line(80).min(1) });
export const processInput = z.strictObject({ name: line(80).min(1), departmentId: id });
export const withVersion = <T extends z.ZodRawShape>(s: z.ZodObject<T>) => s.extend({ version });
export const fieldModule = z.enum(FIELD_MODULES);
export const fieldConfigInput = z.strictObject({ label: line(80).default(''), help: text(600).default(''), visible: z.boolean(), required: z.boolean(), version });
export const customFieldInput = z.strictObject({
  module: fieldModule, step: z.number().int().min(0).max(6), name: line(80).min(1), type: z.enum(['TEXT', 'SINGLE', 'MULTI']),
  required: z.boolean().default(false), options: z.array(line(120).min(1)).max(100).default([]),
});
export const customFieldUpdate = z.strictObject({ name: line(80).min(1), required: z.boolean(), active: z.boolean(), version });
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const five = <T extends z.ZodType>(t: T) => z.array(t).length(5);
const scale = z.strictObject({ name: line(40).min(1), description: line(160) });
export const matrixInput = z.strictObject({
  levels: five(z.strictObject({ name: line(40).min(1), color })), probabilities: five(scale), impacts: five(scale),
  cells: five(five(z.number().int().min(1).max(5))),
});
export const matrixUpdate = z.strictObject({ matrix: matrixInput, version });
export const stepLabelsInput = z.strictObject({ names: z.array(line(40).min(1)).min(5).max(7), version });

const email = z.union([z.literal(''), z.email().max(120)]);
const optDay = z.union([z.literal(''), day]);
/** Parâmetros editáveis pela tela. Cada grupo é gravado como um registro com versão. */
export const PARAMETERS = {
  requests: z.strictObject({ dueDays: z.number().int().min(1).max(365), alertDays: z.number().int().min(0).max(60), requireIdentity: z.boolean(), replyTemplate: text(4000),
    // Com padrão: a cópia de configuração feita antes deste campo continua aceita.
    holderRetentionYears: z.number().int().min(1).max(30).default(10) }),
  deadlines: z.strictObject({ reviewValidityDays: z.number().int().min(1).max(3650), reviewCycleStart: optDay, reviewWarningDays: z.number().int().min(0).max(365), dpiaValidityDays: z.number().int().min(1).max(3650) }),
  /** Menor nível residual que exige aceite e prazo máximo da reavaliação, em meses. */
  risk: z.strictObject({ acceptanceLevel: z.number().int().min(1).max(5), maxMonths: z.number().int().min(1).max(60), maxMonthsCritical: z.number().int().min(1).max(60) }).refine((r) => r.maxMonthsCritical <= r.maxMonths, { path: ['maxMonthsCritical'] }),
  officer: z.strictObject({
    name: line(100), email, substituteName: line(100), substituteEmail: email, substituteUserId: id.nullable(), absenceStart: optDay, absenceEnd: optDay,
  }).refine((o) => !o.absenceStart || !o.absenceEnd || o.absenceStart <= o.absenceEnd, { path: ['absenceEnd'] }),
  security: z.strictObject({
    idleMinutes: z.number().int().min(5).max(480), absoluteMinutes: z.number().int().min(30).max(1440), revalidateMinutes: z.number().int().min(5).max(480),
    reauthMinutes: z.number().int().min(1).max(60), maxExportsPerUser: z.number().int().min(1).max(20), exportExpiryMinutes: z.number().int().min(5).max(1440),
    requestsPerMinute: z.number().int().min(60).max(6000),
  }),
  audit: z.strictObject({ retentionYears: z.number().int().min(1).max(30), alertAttempts: z.number().int().min(3).max(20), alertHours: z.number().int().min(1).max(168) }),
  notifications: z.strictObject({ requestDue: z.boolean(), dpiaPending: z.boolean(), riskAnalysis: z.boolean(), riskAcceptance: z.boolean(), acceptanceDue: z.boolean(), dpiaDraft: z.boolean(), dpiaDivergence: z.boolean(), transferUnknown: z.boolean(), returned: z.boolean(), reviewDue: z.boolean(), certificateDue: z.boolean() }),
} as const;
export type ParameterKey = keyof typeof PARAMETERS;
export type Parameters = { [K in ParameterKey]: z.infer<(typeof PARAMETERS)[K]> };
export const PARAMETER_KEYS = Object.keys(PARAMETERS) as ParameterKey[];
export const DEFAULT_REPLY = `Prezado(a) {titular},

Em atenção à sua solicitação {protocolo} ({natureza}), informamos que:

[descrever a providência adotada ou as informações prestadas]

Caso entenda que a resposta está incompleta, basta responder a esta mensagem, mantendo o número do protocolo.

Atenciosamente,
{encarregado}
Encarregado pelo Tratamento de Dados Pessoais
[nome da empresa]
{email}`;
export const DEFAULT_PARAMETERS: Parameters = {
  requests: { dueDays: 15, alertDays: 3, requireIdentity: true, replyTemplate: DEFAULT_REPLY, holderRetentionYears: 10 },
  deadlines: { reviewValidityDays: 365, reviewCycleStart: '', reviewWarningDays: 30, dpiaValidityDays: 365 },
  risk: { acceptanceLevel: 4, maxMonths: 12, maxMonthsCritical: 6 },
  officer: { name: '', email: '', substituteName: '', substituteEmail: '', substituteUserId: null, absenceStart: '', absenceEnd: '' },
  security: { idleMinutes: 30, absoluteMinutes: 480, revalidateMinutes: 30, reauthMinutes: 5, maxExportsPerUser: 2, exportExpiryMinutes: 15, requestsPerMinute: 600 },
  audit: { retentionYears: 5, alertAttempts: 5, alertHours: 24 },
  notifications: { requestDue: true, dpiaPending: true, riskAnalysis: true, riskAcceptance: true, acceptanceDue: true, dpiaDraft: true, dpiaDivergence: true, transferUnknown: true, returned: true, reviewDue: true, certificateDue: true },
};
export const parameterUpdate = z.strictObject({ value: z.unknown(), version });

const levels = z.strictObject(Object.fromEntries(MODULES.map((m) => [m, z.number().int().min(0).max(2)])) as Record<(typeof MODULES)[number], z.ZodNumber>);
const caps = z.strictObject(Object.fromEntries(CAPABILITIES.map((c) => [c, z.boolean()])) as Record<(typeof CAPABILITIES)[number], z.ZodBoolean>);
export const roleInput = z.strictObject({ name: line(60).min(1), departmentScoped: z.boolean(), levels, capabilities: caps });
export type RoleInput = z.infer<typeof roleInput>;
export const groupInput = z.strictObject({ objectId: guid, name: line(120).min(1), roleId: id.nullable(), departmentId: id.nullable() })
  .refine((g) => g.roleId !== null || g.departmentId !== null, { path: ['roleId'] });

const https = z.string().trim().max(500).refine((s) => { try { const u = new URL(s); return ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password; } catch { return false; } });
const optUrl = z.union([z.literal(''), https]);
export const ssoInput = z.strictObject({
  metadataUrl: optUrl, idpIssuer: line(300).min(1), loginUrl: https, logoutUrl: optUrl, tenantId: guid,
  certificates: z.array(z.string().trim().min(1).max(10_000)).min(1).max(2),
  claims: z.strictObject({ objectId: line(300).min(1), name: line(300).min(1), email: line(300).min(1), groups: line(300).min(1) }), version,
});
export type SsoInput = z.infer<typeof ssoInput>;
/** Chave de acesso: vazia mantém a já guardada. Só caracteres aceitos em cabeçalho HTTP. */
const secret = z.string().trim().max(2000).regex(/^[\x21-\x7e]*$/).default('');
const RESERVED = ['host', 'content-type', 'content-length', 'transfer-encoding', 'connection', 'cookie', 'expect', 'upgrade', 'te', 'trailer', 'proxy-authorization'];
export const siemInput = z.strictObject({
  target: z.enum(Object.keys(SIEM_TARGETS) as [SiemTarget, ...SiemTarget[]]), enabled: z.boolean(),
  host: z.string().trim().max(253).regex(/^[A-Za-z0-9.:-]*$/).default(''), port: z.number().int().min(1).max(65_535).default(6514),
  /** Sem parâmetros no endereço: chave vai em campo próprio, cifrado. */
  url: z.string().trim().max(500).refine((s) => { if (!s) return true; try { const u = new URL(s); return u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash; } catch { return false; } }).default(''),
  format: z.enum(SIEM_FORMATS).default('JSON'), framing: z.enum(['LF', 'OCTET']).default('LF'),
  headerName: z.string().trim().max(60).regex(/^[A-Za-z0-9-]*$/).refine((s) => !RESERVED.includes(s.toLowerCase())).default(''),
  ca: z.string().trim().max(20_000).default(''), secret, secret2: secret, version,
}).superRefine((d, c) => {
  const need = (path: string, bad: boolean) => { if (bad) c.addIssue({ code: 'custom', path: [path], message: 'REQUIRED' }); };
  if (SIEM_TARGETS[d.target].transport === 'syslog') need('host', !d.host); else need('url', !d.url);
  need('headerName', d.target === 'HTTPS' && !d.headerName);
});
export type SiemInput = z.infer<typeof siemInput>;
const uuid = z.union([z.literal(''), z.string().trim().toLowerCase().pipe(z.guid())]);
export const mailInput = z.strictObject({
  sender: email, tenantId: uuid, clientId: uuid,
  domains: z.array(z.string().trim().toLowerCase().max(120).refine((d) => d.includes('.') && d.split('.').every((x) => /^[a-z0-9-]+$/.test(x)))).max(20).transform((l) => [...new Set(l)]),
  types: z.array(z.enum(MAIL_TYPES)).max(MAIL_TYPES.length).transform((l) => [...new Set(l)]), version,
});
export type MailInput = z.infer<typeof mailInput>;
export const dossierInput = z.strictObject({ locale: z.enum(LOCALES) });
export const metadataFetch = z.strictObject({ url: https });
export const typedConfirm = z.strictObject({ confirmation: line(40), version: version.optional() });
export const rootLogin = z.strictObject({ username: z.string().max(100), password: z.string().max(200) });
export const rootPassword = z.strictObject({ password: z.string().min(14).max(200) });
export const rootReauth = z.strictObject({ password: z.string().max(200) });

const optDate = z.union([z.literal(''), day]).default('');
export const auditQuery = z.strictObject({
  from: optDate, to: optDate, actor: line(100).default(''), module: line(40).default(''), action: line(60).default(''),
  result: z.enum(['success', 'denied', 'error']).optional(), severity: z.enum(['critical', 'attention', 'info']).optional(), q, ...paging,
});
