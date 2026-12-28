import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer as createHttps, type Server as HttpsServer } from 'node:https';
import type { IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer as createTls, type Server as TlsServer } from 'node:tls';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { AuditRow } from '../src/core/audit.js';
import { formatEvent, frame, syslogLine } from '../src/siem/format.js';
import { blocked } from '../src/siem/send.js';
import { SiemService } from '../src/siem/siem.service.js';
import { type Client, createHarness, type Harness, kit } from './harness.js';

/** Certificado inventado, válido para localhost, que serve também de autoridade. */
function certificate(name: string): { key: string; cert: string } {
  const dir = mkdtempSync(join(tmpdir(), 'csd-siem-'));
  try { execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-nodes', '-days', '2', '-subj', `/CN=${name}`, '-addext', `subjectAltName=DNS:${name}`, '-keyout', join(dir, 'k'), '-out', join(dir, 'c')], { stdio: 'ignore' }); return { key: readFileSync(join(dir, 'k'), 'utf8'), cert: readFileSync(join(dir, 'c'), 'utf8') }; } finally { rmSync(dir, { recursive: true, force: true }); }
}
const good = certificate('localhost'), wrong = certificate('outro.example'), port = (s: TlsServer | HttpsServer) => (s.address() as AddressInfo).port;
let h: Harness, siem: SiemService, admin: Client, open: (TlsServer | HttpsServer)[] = [];
beforeAll(async () => { h = await createHarness(); await kit(h); siem = h.service(SiemService); admin = await h.login('admin', { reauth: true }); });
afterEach(async () => { await Promise.all(open.map((s) => new Promise((ok) => { s.close(ok); }))); open = []; await h.owner.query('DELETE FROM siem_config'); await h.owner.query('UPDATE siem_outbox SET attempts = 0, delivered_at = NULL, next_try_at = now()'); });
afterAll(() => h.close());

async function syslog(keys = good, at = 0): Promise<{ lines: string[]; port: number; server: TlsServer }> {
  const lines: string[] = [], server = createTls(keys, (s) => { let all = ''; s.on('error', () => undefined); s.on('data', (d: Buffer) => { all += d.toString('utf8'); }); s.on('end', () => { lines.push(...all.split('\n').filter(Boolean)); s.end(); }); });
  server.on('tlsClientError', () => undefined); await new Promise<void>((ok) => { server.listen(at, '127.0.0.1', ok); }); open.push(server); return { lines, port: port(server), server };
}
async function https(status = 200, headers: Record<string, string> = {}): Promise<{ got: { url: string; headers: IncomingHttpHeaders; body: string }[]; port: number }> {
  const got: { url: string; headers: IncomingHttpHeaders; body: string }[] = [], server = createHttps(good, (q, r) => { let body = ''; q.on('data', (d: Buffer) => { body += d.toString('utf8'); }); q.on('end', () => { got.push({ url: q.url ?? '', headers: q.headers, body }); r.writeHead(status, headers); r.end('{}'); }); });
  await new Promise<void>((ok) => { server.listen(0, '127.0.0.1', ok); }); open.push(server); return { got, port: port(server) };
}
const save = async (o: Record<string, unknown>, c = admin) => c.put('/admin/siem', { target: 'QRADAR', enabled: true, host: 'localhost', port: 6514, ca: good.cert, version: (await h.c.siemConfig.findUnique({ where: { id: 1 } }))?.version ?? 0, ...o });
const number = (l: string) => Number(/eventNumber=(\d+)/.exec(l)?.[1]);
const row = (o: Partial<AuditRow> = {}): AuditRow => ({ id: 7n, timestampUtc: new Date('2026-12-28T12:00:00Z'), actorUserId: 3, actorType: 'user', actorRoles: ['Perfil A'], authMethod: 'saml', sessionRef: 'abc', ip: '::ffff:10.0.0.9', userAgent: 'Navegador', method: 'PUT', route: '/api/x', correlationId: 'c-1', module: 'admin', action: 'role_updated', entityType: 'role', entityId: '4', before: { a: 1 }, after: { a: 2 }, result: 'success', reason: null, severity: 8, httpStatus: 200, appVersion: '1.0', host: 'instancia', prevHash: 'p', hash: 'h', ...o });

describe('formatos', () => {
  it('LEEF: cabeçalho, atributos do QRadar e pessoa pelo número', () => { const l = formatEvent(row(), 'LEEF'); expect(l.startsWith('LEEF:1.0|CSD BR|CSD Privacy|1.0|role_updated|')).toBe(true); expect(l.split('|')[5]!.split('\t')).toEqual(expect.arrayContaining(['devTime=1798459200000', 'cat=admin', 'sev=8', 'src=10.0.0.9', 'usrName=user:3', 'outcome=success', 'resource=role:4'])); });
  it('CEF: cabeçalho, gravidade e rótulos só com valor', () => { const l = formatEvent(row({ correlationId: null }), 'CEF'); expect(l).toMatch(/^CEF:0\|CSD BR\|CSD Privacy\|1\.0\|role_updated\|[^|]+\|8\|/); expect(l).toContain('src=10.0.0.9'); expect(l).toContain('cs4Label=after'); expect(l).not.toContain('cs1Label'); });
  it('JSON: mesmo conteúdo da trilha, com o código de integridade', () => expect(JSON.parse(formatEvent(row(), 'JSON'))).toMatchObject({ id: '7', action: 'role_updated', actor_user_id: 3, hash: 'h', product: 'CSD Privacy' }));
  it('conteúdo hostil não cria outra linha nem outro campo', () => {
    const e = row({ reason: 'x\nLEEF:1.0|Falso|\tsev=1|y=z\\', action: 'a|b', userAgent: 'u\r\n<13>1 falso' });
    for (const f of ['LEEF', 'CEF', 'JSON'] as const) { const l = syslogLine(e, f, 'privacy.example\n<1>'); expect(l, f).not.toMatch(/[\r\n]/); expect(l, f).toMatch(/^<107>1 2026-12-28T12:00:00\.000Z privacy\.example--1- CSD-Privacy - /); }
    expect(formatEvent(e, 'LEEF').split('\t').filter((p) => p.startsWith('sev='))).toEqual(['sev=8']); expect(formatEvent(e, 'CEF')).toContain('reason=x LEEF:1.0|Falso| sev\\=1|y\\=z\\\\'); expect(formatEvent(e, 'CEF')).toContain('|a\\|b|');
  });
  it('separação por linha ou por contagem de bytes', () => { expect(frame(['é', 'b'], 'LF').toString()).toBe('é\nb\n'); expect(frame(['é', 'b'], 'OCTET').toString()).toBe('2 é1 b'); });
});
describe('envio', () => {
  it('QRadar por TLS: entrega na ordem, sem repetir e sem dado de pessoa', async () => {
    const s = await syslog(); expect((await save({ port: s.port })).status).toBe(204); expect(s.lines[0]).toContain('reason=connection_test'); s.lines.length = 0;
    const total = await h.c.siemOutbox.count(); expect(await siem.flush()).toBe(total); const ids = s.lines.map(number); expect(ids.length).toBe(total); expect(ids).toEqual([...ids].sort((a, b) => a - b)); expect(new Set(ids).size).toBe(total);
    for (const t of ['Pessoa Administradora', '@example.com']) expect(s.lines.join('\n')).not.toContain(t);
    s.lines.length = 0; expect(await siem.flush()).toBe(0); await admin.post('/admin/departments', { name: 'Departamento Novo' }); expect(await siem.flush()).toBe(1); expect(s.lines[0]).toContain('department');
    const v = (await admin.get('/admin/siem')).body; expect(v.status).toMatchObject({ pending: 0, failing: false, lastError: null }); expect(s.lines[0]).toContain(` ${v.source} CSD-Privacy `);
  });
  it('duas instâncias ao mesmo tempo: cada evento sai uma vez', async () => { const s = await syslog(); await save({ port: s.port }); s.lines.length = 0; const total = await h.c.siemOutbox.count({ where: { deliveredAt: null } }); expect((await Promise.all([siem.flush(), siem.flush(), siem.flush()])).reduce((a, b) => a + b)).toBe(total); expect(new Set(s.lines.map(number)).size).toBe(s.lines.length); });
  it('SIEM fora do ar: nada se perde, há um aviso e um só registro, e o envio volta sozinho', async () => {
    const s = await syslog(), failed = () => h.c.auditEvent.count({ where: { action: 'siem_failed' } }), before = await failed(); await save({ port: s.port }); await siem.flush(); open = []; await new Promise((ok) => { s.server.close(ok); });
    await admin.post('/admin/departments', { name: 'Departamento X' }); const head = await h.c.siemOutbox.findFirstOrThrow({ where: { deliveredAt: null }, orderBy: { eventId: 'asc' } });
    expect(await siem.flush()).toBe(0); expect((await h.c.siemOutbox.findUniqueOrThrow({ where: { eventId: head.eventId } })).attempts).toBe(1); expect((await admin.get('/admin/siem')).body.status).toMatchObject({ failing: true, lastError: 'CONNECT' });
    expect((await admin.get('/notifications')).body.some((n: { type: string }) => n.type === 'siemFailed')).toBe(true); expect((await (await h.login('cgdp')).get('/notifications')).body.some((n: { type: string }) => n.type === 'siemFailed')).toBe(false);
    const again = await syslog(good, s.port); expect(await siem.flush()).toBe(0); expect(again.lines).toEqual([]); // ainda dentro da espera
    await h.c.siemOutbox.updateMany({ where: { deliveredAt: null }, data: { nextTryAt: new Date(0) } }); expect(await siem.flush()).toBeGreaterThan(0); expect(number(again.lines[0]!)).toBe(Number(head.eventId)); expect(await failed()).toBe(before + 1); expect(await h.c.auditEvent.count({ where: { action: 'siem_recovered' } })).toBeGreaterThan(0); expect((await admin.get('/admin/siem')).body.status.failing).toBe(false);
  });
  it('Splunk: token no cabeçalho, evento no formato do coletor', async () => {
    const s = await https(); expect((await save({ target: 'SPLUNK', url: `https://localhost:${s.port}`, secret: 'token-inventado' })).status).toBe(204); s.got.length = 0; await siem.flush();
    expect(s.got[0]!.url).toBe('/services/collector/event'); expect(s.got[0]!.headers.authorization).toBe('Splunk token-inventado'); expect(JSON.parse(s.got[0]!.body.split('\n')[0]!)).toMatchObject({ source: 'csd-privacy', sourcetype: 'csd:privacy:audit', event: { product: 'CSD Privacy' } });
  });
  it('Google SecOps e HTTPS genérico: chaves nos cabeçalhos certos', async () => {
    const s = await https(), url = `https://localhost:${s.port}/feed:importPushLogs`; expect((await save({ target: 'GOOGLE', url, secret: 'api-1' })).body.details).toEqual([{ field: 'secret2', code: 'REQUIRED' }]);
    expect((await save({ target: 'GOOGLE', url, secret: 'api-1', secret2: 'feed-2' })).status).toBe(204); expect(s.got[0]).toMatchObject({ url: '/feed:importPushLogs', headers: { 'x-goog-api-key': 'api-1', 'x-webhook-access-key': 'feed-2' } });
    expect((await save({ target: 'HTTPS', url, headerName: 'X-Chave', secret: 'k-3' })).status).toBe(204); expect(s.got.at(-1)!.headers['x-chave']).toBe('k-3');
  });
});
describe('proteções', () => {
  it('certificado de outra autoridade ou de outro nome é recusado, e nada é salvo', async () => {
    const s = await syslog(); expect((await save({ port: s.port, ca: '' })).body.code).toBe('SIEM_CERTIFICATE'); expect((await save({ port: s.port, ca: wrong.cert })).body.code).toBe('SIEM_CERTIFICATE');
    const other = await syslog(wrong); expect((await save({ port: other.port, ca: wrong.cert })).body.code).toBe('SIEM_CERTIFICATE'); expect(await h.c.siemConfig.count()).toBe(0); expect(s.lines).toEqual([]);
  });
  it.each(['169.254.169.254', '169.254.170.2', '0.0.0.0', '224.0.0.1', '255.255.255.255', 'fe80::1', 'fd00:ec2::254', '::ffff:169.254.169.254', '64:ff9b::a9fe:a9fe', '::'])('nunca conecta em %s', (ip) => { expect(blocked(ip, true)).toBe(true); expect(blocked(ip, false)).toBe(true); });
  it('o próprio servidor só vale em desenvolvimento; rede interna vale', () => { for (const ip of ['127.0.0.1', '127.9.9.9', '::1']) { expect(blocked(ip, false)).toBe(true); expect(blocked(ip, true)).toBe(false); } for (const ip of ['10.1.2.3', '192.168.0.5', '172.16.0.1', 'fd12::1']) expect(blocked(ip, false)).toBe(false); });
  it('endereço de metadados é recusado também pela tela', async () => { expect((await save({ host: '169.254.169.254' })).body.code).toBe('SIEM_ADDRESS'); expect((await save({ target: 'SPLUNK', url: 'https://169.254.169.254/', secret: 'x' })).body.code).toBe('SIEM_ADDRESS'); });
  it('redirecionamento não é seguido e recusa do destino tem motivo claro', async () => {
    const other = await https(), r = await https(302, { Location: `https://localhost:${other.port}/` }), no = await https(403); expect((await save({ target: 'SPLUNK', url: `https://localhost:${r.port}`, secret: 'x' })).body.code).toBe('SIEM_REJECTED'); expect(other.got).toEqual([]); expect((await save({ target: 'SPLUNK', url: `https://localhost:${no.port}`, secret: 'x' })).body.code).toBe('SIEM_AUTH');
  });
  it.each([{ target: 'SPLUNK', url: 'http://siem.example' }, { target: 'SPLUNK', url: 'https://u:p@siem.example' }, { target: 'GOOGLE', url: 'https://siem.example/?key=abc' }, { target: 'HTTPS', url: 'https://siem.example', headerName: 'Host', secret: 'x' }, { target: 'HTTPS', url: 'https://siem.example', headerName: 'X-A', secret: 'a\r\nX-B: c' }, { host: 'a b' }, { host: '' }, { port: 0 }, { ca: 'nao-e-certificado' }, { target: 'OUTRO' }])('recusa configuração inválida %#', async (o) => expect((await save({ enabled: false, ...o })).body.code).toBe('VALIDATION'));
  it('a chave fica cifrada, não volta à tela nem à trilha, e não segue para outro endereço', async () => {
    const s = await https(), key = 'chave-muito-secreta', url = `https://localhost:${s.port}`; await save({ target: 'SPLUNK', url, secret: key });
    expect((await admin.get('/admin/siem')).text).not.toContain(key); expect((await admin.get('/admin/siem')).body.savedKeys).toBe(1); for (const t of ['siem_config', 'audit_event']) expect((await h.owner.query(`SELECT string_agg(x::text, ' ') t FROM ${t} x`)).rows[0].t, t).not.toContain(key);
    s.got.length = 0; expect((await save({ target: 'SPLUNK', url })).status).toBe(204); expect(s.got[0]!.headers.authorization).toBe(`Splunk ${key}`);
    const evil = await https(); expect((await save({ target: 'SPLUNK', url: `https://localhost:${evil.port}` })).body.details).toEqual([{ field: 'secret', code: 'REQUIRED' }]); expect(evil.got).toEqual([]);
  });
  it('só administração, com identidade confirmada; duas edições não se sobrepõem', async () => {
    const cgdp = await h.login('cgdp', { reauth: true }), old = await h.login('admin-2'); expect((await cgdp.get('/admin/siem')).status).toBe(404); expect((await save({ enabled: false }, cgdp)).status).toBe(404); expect((await save({ enabled: false }, old)).body.code).toBe('REAUTH_REQUIRED'); expect((await old.post('/admin/siem/test')).body.code).toBe('REAUTH_REQUIRED');
    expect((await admin.post('/admin/siem/test')).body.code).toBe('SIEM_NOT_SET'); expect((await save({ enabled: false })).status).toBe(204); expect((await save({ enabled: false, version: 0 })).status).toBe(409);
  });
  it('desligado não envia; a fila é podada sem tocar na trilha', async () => {
    const s = await syslog(); await save({ port: s.port, enabled: false }); expect(await siem.flush()).toBe(0); expect(s.lines).toEqual([]); const trail = await h.c.auditEvent.count(), [first] = await h.c.siemOutbox.findMany({ orderBy: { eventId: 'asc' }, take: 1 });
    await h.c.siemOutbox.update({ where: { eventId: first!.eventId }, data: { nextTryAt: new Date(Date.now() - 31 * 86_400_000) } }); const n = await h.c.siemOutbox.count(); await siem.cleanup(); expect(await h.c.siemOutbox.count()).toBe(n - 1); expect(await h.c.auditEvent.count()).toBe(trail);
    await h.c.siemConfig.update({ where: { id: 1 }, data: { enabled: true } }); await h.c.siemOutbox.updateMany({ data: { nextTryAt: new Date(0) } }); await siem.cleanup(); expect(await h.c.siemOutbox.count()).toBe(n - 1);
  });
});
