import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditService } from '../src/admin/audit.service.js';
import { buckets } from '../src/auth/guard.js';
import { origin } from '../src/core/audit.js';
import { DecryptError } from '../src/core/crypto.js';
import { refusal, Refusals } from '../src/core/refusals.js';
import { ExportService } from '../src/exports/export.service.js';
import { Reports } from '../src/exports/reports.js';
import { JobsService } from '../src/jobs/jobs.service.js';
import { RequestsService } from '../src/requests/requests.service.js';
import { ACS, type Client, createHarness, dep, type Harness, kit } from './harness.js';

let h: Harness, k: Awaited<ReturnType<typeof kit>>, admin: Client, dpo: Client, cgdp: Client, a: Client, b: Client, auditor: Client;
beforeAll(async () => {
  h = await createHarness({ APP_VERSION: '1.0.0' }); k = await kit(h);
  [admin, dpo, cgdp, a, b, auditor] = await Promise.all([h.login('admin', { reauth: true }), h.login('encarregado', { reauth: true }), h.login('cgdp'), h.login('colaborador-a'), h.login('colaborador-b'), h.login('auditoria', { reauth: true })]) as [Client, Client, Client, Client, Client, Client];
});
beforeEach(async () => { buckets.clear(); await h.service(Refusals).flush(true); });
afterAll(() => h.close());

const top = async () => (await h.c.auditEvent.findFirst({ orderBy: { id: 'desc' }, select: { id: true } }))?.id ?? 0n;
/** Eventos gravados durante a ação. */
async function during(fn: () => PromiseLike<unknown>) { const from = await top(); await fn(); return h.c.auditEvent.findMany({ where: { id: { gt: from } }, orderBy: { id: 'asc' } }); }
const text = async () => (await h.owner.query("SELECT string_agg(a::text, ' ') t FROM audit_event a")).rows[0].t as string;
const anon = (u: string) => request(h.http).get(u);

describe('de onde, quem, o quê e com qual resultado', () => {
  it('todo evento leva horário, origem, navegador, rota, versão e servidor', async () => {
    const [e] = await during(() => admin.get('/admin/users').set('User-Agent', 'Navegador de teste'));
    expect(e).toMatchObject({ action: 'users_viewed', actorType: 'user', actorUserId: admin.userId, authMethod: 'saml', method: 'GET', route: '/api/admin/users', userAgent: 'Navegador de teste', appVersion: '1.0.0', host: origin.host, result: 'success' });
    expect(e!.ip).toMatch(/127\.0\.0\.1/); expect(e!.correlationId).toBeTruthy(); expect(e!.sessionRef).toBeTruthy(); expect(admin.cookie).not.toContain(e!.sessionRef!);
  });
  it('separa pessoa não identificada de ação do próprio sistema', async () => {
    const [e] = await during(() => anon('/api/dashboard')); expect(e).toMatchObject({ action: 'session_invalid', actorType: 'anonymous', result: 'denied', httpStatus: 401 });
    expect(await h.c.auditEvent.findFirstOrThrow({ where: { action: 'system_started' } })).toMatchObject({ actorType: 'system', ip: null, after: { version: '1.0.0', environment: 'DEV', keyId: 't1', breakGlass: false, logLevel: 'silent' } });
    expect((await auditor.get(`/audit?actor=${encodeURIComponent('não identificado')}`)).body.items.every((x: { actorType: string }) => x.actorType === 'anonymous')).toBe(true);
  });
  it('conferir a própria sessão na tela de entrada não enche a trilha', async () => expect(await during(() => anon('/api/auth/me'))).toEqual([]));
});

describe('recusas', () => {
  const one = async (fn: () => PromiseLike<unknown>, x: Record<string, unknown>) => { const l = await during(fn); expect(l.map((e) => e.action)).toEqual([x.action]); expect(l[0]).toMatchObject({ result: 'denied', ...x }); return l[0]!; };
  it('dados recusados: nomes dos campos, nunca o que foi digitado', async () => {
    const mark = 'VALOR-DIGITADO-UNICO', e = await one(() => dpo.post('/requests', { ...k.request({ description: mark, receivedAt: mark, linkId: 'x' }), [`campo ${mark}`]: 1, isAdmin: true }), { action: 'input_refused', module: 'requests', httpStatus: 422, severity: 5 });
    expect((e.after as { fields: string[] }).fields).toEqual(expect.arrayContaining(['receivedAt', 'linkId', 'extra'])); expect(await text()).not.toContain(mark);
  });
  it('nome de campo inventado por quem envia não é repetido na trilha', async () => {
    const e = await one(() => a.post('/inventory/activities', { ...k.activity(1), options: { 'NOME INVENTADO <b>': 'x' } }), { action: 'input_refused', module: 'inventory' }); expect(e).toMatchObject({ after: { fields: ['options.extra'] }, severity: 5 }); expect(await text()).not.toContain('NOME INVENTADO');
    expect(refusal('VALIDATION', 422, [{ field: 'options.<b>texto', code: 'INVALID' }, { field: 'name', code: 'INVALID' }], true)!.after).toEqual({ fields: ['outro', 'name'] });
  });
  it('CPF e e-mail recusados não vão para a trilha, nem quando digitados no endereço', async () => {
    await one(() => dpo.post('/requests', k.request({ description: 'CPF 529.982.247-25 e titular@exemplo.com' })), { action: 'holder_data_refused' });
    for (const u of ['/api/titular@exemplo.com', '/api/titular%40exemplo.com', '/api/x/529.982.247-25', '/api/x/52998224725', '/api/auth/me?cpf=52998224725']) await anon(u);
    expect(await text()).not.toMatch(/529\.982|52998224725|titular.{0,3}exemplo/);
  });
  it('corpo inválido e corpo grande', async () => {
    const send = (t: string) => request(h.http).post('/api/requests').set('Cookie', dpo.cookie).set('X-CSRF-Token', dpo.csrf).set('Content-Type', 'application/json').send(t);
    await one(() => send('{"a":'), { action: 'input_refused', reason: 'MALFORMED', httpStatus: 400, severity: 5 }); await one(() => send(JSON.stringify({ x: 'x'.repeat(1_100_000) })), { action: 'input_refused', reason: 'TOO_LARGE', httpStatus: 413 });
  });
  it('registro de outro departamento e endereço que não existe', async () => {
    const id = (await a.post('/inventory/activities', k.activity(await dep(h, 'A')))).body.id as number;
    await one(() => b.get(`/inventory/activities/${id}`), { action: 'record_unavailable', module: 'inventory', httpStatus: 404, severity: 5, actorUserId: b.userId }); await one(() => a.get('/wp-admin.php'), { action: 'route_unknown', httpStatus: 404 });
  });
  it('perfil sem permissão, token CSRF e falta de reautenticação: um evento cada', async () => {
    await one(() => a.get('/admin/users'), { action: 'access_denied', httpStatus: 404 }); await one(() => h.client(dpo.cookie, 'x').post('/requests', k.request()), { action: 'csrf_failure', reason: 'token', httpStatus: 403 });
    await one(() => request(h.http).post('/api/requests').set('Cookie', dpo.cookie).set('X-CSRF-Token', dpo.csrf).set('Origin', 'https://outro.example').send({}), { action: 'csrf_failure', reason: 'origin' }); await one(() => cgdp.post('/audit/verify'), { action: 'access_denied' });
    const old = await h.login('admin-2'); await one(() => old.put('/admin/matrix', { matrix: [], version: 0 }), { action: 'action_refused', reason: 'REAUTH_REQUIRED', httpStatus: 403 });
  });
  it('tentativa de contornar regra de segurança tem gravidade alta', async () => {
    const me = (await admin.get('/admin/users')).body.items.find((u: { id: number }) => u.id === admin.userId);
    await one(() => admin.put(`/admin/users/${admin.userId}/active`, { active: false, version: me.version }), { action: 'action_refused', reason: 'OWN_USER', severity: 7 });
  });
  it('arquivo recusado e arquivo conferido guardam o código do conteúdo, não o conteúdo', async () => {
    await one(() => admin.csv('/admin/lists/import/preview', Buffer.from([0xff, 0xfe, 0x00])), { action: 'file_refused', module: 'admin' });
    const l = await during(() => admin.csv('/admin/lists/import/preview', 'Lista;Nome\r\nSistemas e repositórios;NOME-DO-ARQUIVO-UNICO\r\n')); expect(l).toHaveLength(1); expect(l[0]).toMatchObject({ action: 'import_checked', after: { kind: 'lists', errors: 0 } }); expect((l[0]!.after as { file: string }).file).toMatch(/^[0-9a-f]{64}$/); expect(await text()).not.toContain('NOME-DO-ARQUIVO-UNICO');
  });
  it('entrada recusada não guarda a resposta do SAML nem a sessão', async () => {
    const l = await during(() => request(h.http).post('/api/auth/saml/acs').type('form').send({ SAMLResponse: 'RESPOSTA-UNICA' })); expect(l.map((e) => e.action)).toEqual(['login_failure']); expect(l[0]!.actorType).toBe('anonymous');
    const t = await text(); for (const s of ['RESPOSTA-UNICA', admin.cookie.split('=')[1]!, admin.csrf, ACS]) expect(t).not.toContain(s);
  });
  it('excesso: grava as primeiras e agrupa as demais, com a quantidade', async () => {
    const l = await during(async () => { for (let i = 0; i < 50; i++) await a.get(`/inventory/activities/${900_000 + i}`); }); expect(l.filter((e) => e.action === 'record_unavailable')).toHaveLength(20);
    const rest = await during(() => h.service(Refusals).flush(true)); expect(rest).toHaveLength(1); expect(rest[0]).toMatchObject({ action: 'record_unavailable', after: { grouped: 30 }, actorUserId: a.userId }); expect(await during(() => h.service(Refusals).flush(true))).toEqual([]);
  });
  it('limite de requisições', async () => { const l = await during(async () => { for (let i = 0; i < 63; i++) await request(h.http).post('/api/auth/saml/acs').type('form').send({}); }); expect(l.filter((e) => e.action === 'limit_exceeded').map((e) => [e.httpStatus, e.actorType, e.severity])).toEqual(Array(3).fill([429, 'anonymous', 6])); });
});

describe('leitura e saída de dados', () => {
  it('abrir atividade, DPIA e solicitação, e consultar, deixam registro', async () => {
    const act = (await cgdp.post('/inventory/activities', k.activity(await dep(h, 'A'), { name: 'Atividade lida' }))).body.id as number, dpia = (await cgdp.post('/dpias', k.dpia())).body.id as number, req = (await dpo.post('/requests', k.request())).body.id as number;
    for (const [u, entityType, id] of [[`/inventory/activities/${act}`, 'activity', act], [`/dpias/${dpia}`, 'dpia', dpia], [`/requests/${req}`, 'subject_request', req]] as const) { const l = await during(() => dpo.get(u)); expect(l).toHaveLength(1); expect(l[0]).toMatchObject({ action: 'record_viewed', entityType, entityId: String(id), actorUserId: dpo.userId }); }
    const [l] = await during(() => dpo.get(`/lookup?dimension=systems&itemId=${k.ids.sysA}`)); expect(l).toMatchObject({ action: 'lookup_viewed', after: { dimension: 'systems', itemId: k.ids.sysA } });
  });
  it('se a trilha falhar, a leitura não acontece', async () => {
    const id = (await dpo.post('/requests', k.request({ description: 'CONTEUDO-PROTEGIDO' }))).body.id as number;
    await h.owner.query("CREATE FUNCTION g() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'x'; END $$"); await h.owner.query('CREATE TRIGGER g BEFORE INSERT ON audit_event FOR EACH ROW EXECUTE FUNCTION g()');
    const r = await dpo.get(`/requests/${id}`); await h.owner.query('DROP TRIGGER g ON audit_event'); expect(r.status).toBe(500); expect(r.text).not.toContain('CONTEUDO-PROTEGIDO');
  });
  it('pedir, baixar e falhar uma exportação', async () => {
    const id = (await dpo.post('/inventory/export/csv')).body.id as string, l = await during(() => dpo.get(`/exports/${id}/file`)); expect(l.map((e) => e.action)).toEqual(['export_downloaded']); expect(l[0]).toMatchObject({ entityId: id, severity: 5 });
    const [no] = await during(() => cgdp.get(`/exports/${id}/file`)); expect(no).toMatchObject({ action: 'record_unavailable', actorUserId: cgdp.userId });
    const x = h.service(ExportService), f = await during(() => h.db.client.exportFile.create({ data: { id: '00000000-0000-4000-8000-000000000001', userId: dpo.userId, fileName: 'x.csv', mime: 'text/csv', expiresAt: new Date(Date.now() + 60_000) } }).then(() => x.run('00000000-0000-4000-8000-000000000001', 'nao-existe', {})));
    expect(f).toHaveLength(1); expect(f[0]).toMatchObject({ action: 'export_failed', result: 'error', after: { kind: 'nao-existe' }, actorUserId: dpo.userId }); expect(h.service(Reports)).toBeTruthy();
  });
  it('a trilha exportada traz os atributos novos', async () => { const id = (await auditor.post('/audit/export?severity=critical')).body.id as string, csv = (await auditor.get(`/exports/${id}/file`)).text; expect(csv.split('\r\n')[0]).toMatch(/http_status.*app_version.*host|user_agent.*http_status/); });
});

describe('funcionamento do sistema', () => {
  const start = () => during(() => h.service(JobsService).onApplicationBootstrap()), env = (e: unknown) => e as { APP_VERSION: string };
  it('versão nova e chave nova ficam registradas na partida', async () => {
    env(h.env).APP_VERSION = '1.1.0'; expect((await start()).map((e) => [e.action, e.before, e.after]).slice(1)).toEqual([['version_changed', { version: '1.0.0' }, { version: '1.1.0' }]]); expect((await start()).map((e) => e.action)).toEqual(['system_started']);
    await h.c.auditEvent.findFirstOrThrow({ where: { action: 'version_changed', actorType: 'system', severity: 5 } });
    const jobs = h.service(JobsService) as unknown as { crypto: object }, real = jobs.crypto; jobs.crypto = { keyId: 't2' }; const l = await start(); jobs.crypto = real; expect(l.map((e) => e.action)).toEqual(['system_started', 'key_rotated']); expect(l[1]).toMatchObject({ before: { keyId: 't1' }, after: { keyId: 't2' }, severity: 8 });
  });
  it('sessão abandonada tem o fim registrado', async () => {
    const x = await h.login('substituto'); await h.c.session.updateMany({ where: { userId: x.userId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const l = await during(() => h.service(JobsService).cleanup()); expect(l.map((e) => [e.action, e.reason, e.actorUserId, e.actorType])).toEqual([['session_expired', 'abandoned', x.userId, 'user']]); expect(await h.c.session.count({ where: { userId: x.userId } })).toBe(0);
  });
  it('falha de tarefa em segundo plano aparece e volta para a fila', async () => {
    const j = h.service(JobsService) as unknown as { guarded(n: string, f: () => Promise<unknown>): Promise<void> }; const l = await during(() => expect(j.guarded('audit-daily', async () => { throw new TypeError('segredo'); })).rejects.toThrow());
    expect(l).toHaveLength(1); expect(l[0]).toMatchObject({ action: 'job_failed', reason: 'TypeError', after: { job: 'audit-daily' }, severity: 8, result: 'error' }); expect(JSON.stringify(l, (_, v: unknown) => (typeof v === 'bigint' ? String(v) : v))).not.toContain('segredo');
  });
  it('erro interno: resposta genérica, evento com o mesmo código da ocorrência; falha ao decifrar é crítica', async () => {
    const svc = h.service(RequestsService); for (const [err, severity] of [[new TypeError('detalhe interno'), 6], [new DecryptError('detalhe interno'), 8]] as const) {
      const spy = vi.spyOn(svc, 'list').mockRejectedValue(err), from = await top(), r = await dpo.get('/requests'); spy.mockRestore();
      expect(r.status).toBe(500); expect(Object.keys(r.body).sort()).toEqual(['code', 'requestId']); await expect.poll(() => h.c.auditEvent.findFirst({ where: { id: { gt: from }, action: 'internal_error' } })).toMatchObject({ severity, httpStatus: 500, correlationId: r.body.requestId, result: 'error' });
    }
    expect(await text()).not.toContain('detalhe interno');
  });
});

describe('cadeia e avisos', () => {
  it('eventos anteriores, sem os atributos novos, continuam conferindo', async () => {
    const s = h.service(AuditService), v = origin.version, n = origin.host; origin.version = origin.host = null; try { await dpo.get('/requests/999999'); await h.db.log({ module: 'system', action: 'system_started', actorType: 'system' }); } finally { origin.version = v; origin.host = n; }
    await dpo.get('/requests/999999'); expect(await h.c.auditEvent.count({ where: { appVersion: null } })).toBeGreaterThan(0); expect((await s.verify()).ok).toBe(true);
  });
  it.each([['http_status', '200'], ['app_version', "'9'"], ['host', "'outro'"]])('alterar %s por fora quebra a conferência', async (col, val) => {
    const s = h.service(AuditService), e = await h.c.auditEvent.findFirstOrThrow({ where: { httpStatus: { not: null }, appVersion: { not: null } } }), old = (await h.owner.query(`SELECT ${col} v FROM audit_event WHERE id = $1`, [String(e.id)])).rows[0].v;
    await h.owner.query('ALTER TABLE audit_event DISABLE TRIGGER USER'); await h.owner.query(`UPDATE audit_event SET ${col} = ${val} WHERE id = $1`, [String(e.id)]); expect(await s.verify()).toMatchObject({ ok: false, brokenAt: String(e.id) });
    await h.owner.query(`UPDATE audit_event SET ${col} = $2 WHERE id = $1`, [String(e.id), old]); await h.owner.query('ALTER TABLE audit_event ENABLE TRIGGER USER'); expect((await s.verify()).ok).toBe(true);
  });
  it('recusas repetidas viram aviso para quem consulta a trilha, e só para essas pessoas', async () => {
    for (let i = 0; i < 6; i++) await request(h.http).post('/api/auth/saml/acs').type('form').send({ SAMLResponse: 'x' });
    const list = async (c: Client) => (await c.get('/notifications')).body.filter((n: { type: string }) => n.type === 'securityAlert') as { variant: string; params: { count: number }; path: string }[];
    const l = await list(auditor); expect(l.map((n) => n.variant).sort()).toEqual(['access', 'signin']); expect(l.find((n) => n.variant === 'signin')!.params.count).toBeGreaterThanOrEqual(5); expect(await list(cgdp)).toEqual([]);
    const cur = (await admin.get('/admin/parameters/audit')).body; expect((await admin.put('/admin/parameters/audit', { value: { ...cur.value, alertAttempts: 21 }, version: cur.version })).status).toBe(422);
  });
});
