import { isIP } from 'node:net';
import { dictionaries, type MessageKey, type SiemFormat } from '@csd/shared';
import { type AuditRow, payload } from '../core/audit.js';

const VENDOR = 'CSD BR', PRODUCT = 'CSD Privacy', MAX_DETAIL = 6_000;
/** Uma linha por evento: sem tabulação, quebra de linha nem caractere de controle. */
const flat = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ');
const detail = (v: unknown): string | null => { if (v === null || v === undefined) return null; const s = JSON.stringify(v); return s.length > MAX_DETAIL ? '{"truncated":true}' : s; };
const address = (ip: string | null): { v4?: string; v6?: string } => { const a = (ip ?? '').replace(/^::ffff:(?=\d+\.)/i, ''), f = isIP(a); return f === 4 ? { v4: a } : f === 6 ? { v6: a } : {}; };
/** A pessoa segue pelo número. O nome só é resolvido na tela da trilha. */
const who = (e: AuditRow): string => (e.actorUserId ? `user:${e.actorUserId}` : e.actorType);
const entity = (e: AuditRow): string | null => (e.entityType ? `${e.entityType}${e.entityId ? `:${e.entityId}` : ''}` : null);
const pairs = (o: Record<string, string | number | null | undefined>): [string, string][] => Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => [k, flat(String(v))]);

/** O conteúdo coberto pelo hash, mais o hash. */
export const record = (e: AuditRow): Record<string, unknown> => ({ vendor: VENDOR, product: PRODUCT, ...(JSON.parse(payload(e)) as Record<string, unknown>), hash: e.hash });

/** LEEF 1.0 (IBM QRadar): atributos separados por tabulação. */
function leef(e: AuditRow): string {
  const ip = address(e.ip), head = (s: string) => flat(s).replace(/\|/g, '/');
  const attrs = pairs({
    devTime: e.timestampUtc.getTime(), cat: e.module, sev: e.severity, src: ip.v4 ?? ip.v6, usrName: who(e), outcome: e.result, reason: e.reason, resource: entity(e), eventNumber: String(e.id), actorType: e.actorType, role: e.actorRoles.join(','), authMethod: e.authMethod, sessionRef: e.sessionRef,
    httpMethod: e.method, url: e.route, httpStatus: e.httpStatus, correlationId: e.correlationId, userAgent: e.userAgent, instance: e.host, before: detail(e.before), after: detail(e.after), hash: e.hash,
  });
  return `LEEF:1.0|${head(VENDOR)}|${head(PRODUCT)}|${head(e.appVersion ?? 'local')}|${head(e.action)}|${attrs.map(([k, v]) => `${k}=${v}`).join('\t')}`;
}
/** Nome do evento por extenso. Ação sem texto segue pelo código: nada pode travar a fila. */
const title = (action: string): string => (dictionaries['pt-BR'] as Partial<Record<MessageKey, string>>)[`audit.action.${action}` as MessageKey] ?? action;
/** CEF 0 (Microsoft Sentinel e outros). */
function cef(e: AuditRow): string {
  const ip = address(e.ip), head = (s: string) => flat(s).replace(/([\\|])/g, '\\$1'), value = (s: string) => s.replace(/([\\=])/g, '\\$1');
  const attrs = pairs({
    rt: e.timestampUtc.getTime(), externalId: String(e.id), cat: e.module, src: ip.v4, ...(ip.v6 ? { c6a2Label: 'Source IPv6 Address', c6a2: ip.v6 } : {}), suid: who(e), act: e.action, outcome: e.result, reason: e.reason, requestMethod: e.method, request: e.route, requestClientApplication: e.userAgent, dvchost: e.host,
    cs1Label: 'correlationId', cs1: e.correlationId, cs2Label: 'entity', cs2: entity(e), cs3Label: 'before', cs3: detail(e.before), cs4Label: 'after', cs4: detail(e.after), cs5Label: 'hash', cs5: e.hash, cs6Label: 'roles', cs6: e.actorRoles.join(','), cn1Label: 'httpStatus', cn1: e.httpStatus,
  }).filter(([k], _i, all) => !k.endsWith('Label') || all.some(([x]) => x === k.slice(0, -5)));
  return `CEF:0|${head(VENDOR)}|${head(PRODUCT)}|${head(e.appVersion ?? 'local')}|${head(e.action)}|${head(title(e.action))}|${e.severity}|${attrs.map(([k, v]) => `${k}=${value(v)}`).join(' ')}`;
}
export const formatEvent = (e: AuditRow, f: SiemFormat): string => (f === 'LEEF' ? leef(e) : f === 'CEF' ? cef(e) : JSON.stringify(record(e)));

/** RFC 5424, instalação 13 (auditoria). `host` identifica a origem no SIEM e não muda a cada publicação. */
export function syslogLine(e: AuditRow, f: SiemFormat, host: string): string {
  const level = e.severity >= 9 ? 2 : e.severity >= 7 ? 3 : e.severity >= 5 ? 4 : 6;
  return `<${13 * 8 + level}>1 ${e.timestampUtc.toISOString()} ${host.replace(/[^\w.-]/g, '-') || '-'} CSD-Privacy - ${e.action.slice(0, 32)} - ${formatEvent(e, f)}`;
}
/** Quebra de linha (aceita por QRadar, rsyslog e syslog-ng) ou contagem de bytes (RFC 5425). */
export const frame = (lines: string[], framing: string): Buffer => Buffer.concat(lines.map((l) => { const b = Buffer.from(l, 'utf8'); return framing === 'OCTET' ? Buffer.concat([Buffer.from(`${b.length} `), b]) : Buffer.concat([b, Buffer.from('\n')]); }));
/** Splunk HTTP Event Collector: um objeto por evento, com horário em segundos. */
export const splunkBody = (l: AuditRow[], host: string): string => l.map((e) => JSON.stringify({ time: e.timestampUtc.getTime() / 1000, host, source: 'csd-privacy', sourcetype: 'csd:privacy:audit', event: record(e) })).join('\n');
export const jsonLines = (l: AuditRow[]): string => l.map((e) => JSON.stringify(record(e))).join('\n');
