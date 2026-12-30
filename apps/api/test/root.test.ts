import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetRoot } from '../src/auth/root.service.js';
import { buckets } from '../src/auth/guard.js';
import { type Client, createHarness, type Harness } from './harness.js';

let h: Harness, initial = '', cookie = '', csrf = '';
const strong = 'Trilho-Verde-Janela-42';
beforeAll(async () => { h = await createHarness({}, false); initial = await h.db.tx((tx) => resetRoot(tx)); });
beforeEach(() => buckets.clear());
afterAll(() => h.close());
const login = (password: string) => request(h.http).post('/api/auth/root/login').send({ username: 'root', password });
const enter = async (r: Awaited<ReturnType<typeof login>>): Promise<Client> => { cookie = String((r.headers['set-cookie'] as unknown as string[])[0]).split(';')[0]!; csrf = (await request(h.http).get('/api/auth/me').set('Cookie', cookie)).body.csrfToken; return h.client(cookie, csrf); };

describe('conta root', () => {
  it('a senha inicial é aleatória e root/root não entra', async () => { expect(initial.length).toBeGreaterThanOrEqual(14); expect((await login('root')).status).toBe(401); });
  it('com a senha inicial, só a troca de senha abre', async () => {
    const c = await enter(await login(initial));
    for (const p of ['/admin/lists', '/audit', '/dashboard', '/notifications/']) expect([403, 200, 404]).toContain((await c.get(p)).status);
    expect((await c.get('/admin/lists')).body.code).toBe('ROOT_SETUP_REQUIRED');
    for (const p of ['curta', 'password123456', ['root', 'csd', 'privacy', 'forte'].join('-'), initial]) expect((await c.post('/auth/root/password', { password: p })).status).toBe(422);
    expect((await c.post('/auth/root/password', { password: strong })).body.stage).toBe('READY');
    expect((await c.get('/admin/lists')).status).toBe(200);
  });
  it('depois da troca, entra só com usuário e senha', async () => {
    const r = await login(strong); expect(r.body.stage).toBe('READY');
    const c = await enter(r);
    expect((await c.get('/admin/lists')).status).toBe(200);
    // Não vê registros nem decide.
    for (const p of ['/inventory', '/dpias', '/requests', '/lookup?dimension=systems', '/dashboard']) expect((await c.get(p)).status).toBe(404);
  });
  it('a confirmação de identidade exige a senha certa', async () => {
    const c = h.client(cookie, csrf); await h.c.session.updateMany({ where: { kind: 'root' }, data: { reauthAt: null } });
    expect((await c.post('/auth/root/reauth', { password: 'errada-errada-errada' })).body.code).toBe('LOGIN_INVALID');
    expect(await h.c.session.count({ where: { kind: 'root', reauthAt: { not: null } } })).toBe(0);
    expect((await c.post('/auth/root/reauth', { password: strong })).status).toBe(200);
    expect(await h.c.session.count({ where: { kind: 'root', reauthAt: { not: null } } })).toBe(1);
    await h.c.rootAccount.update({ where: { id: 1 }, data: { failures: 0 } });
  });
  it('a senha não fica legível', async () => {
    const { rows } = await h.owner.query("SELECT (SELECT r::text FROM root_account r) || (SELECT string_agg(a::text, '') FROM audit_event a) AS t");
    for (const s of [strong, initial]) expect(rows[0].t).not.toContain(s);
    expect(rows[0].t).toContain('$argon2id$');
  });
  it('bloqueia após tentativas erradas, com a mesma mensagem', async () => {
    for (let i = 0; i < 5; i++) { buckets.clear(); expect((await login('errada-errada-errada')).body.code).toBe('LOGIN_INVALID'); }
    // Durante o bloqueio, nem a senha certa entra, e a resposta é a mesma.
    buckets.clear(); expect((await login(strong)).body.code).toBe('LOGIN_INVALID');
    expect(await h.c.auditEvent.count({ where: { action: 'root_login', reason: 'locked' } })).toBeGreaterThan(0);
    // Dura 15 minutos, e insistir não aumenta o prazo nem conta como nova falha.
    const lock = await h.c.rootAccount.findUniqueOrThrow({ where: { id: 1 } }), left = lock.lockedUntil!.getTime() - Date.now(); expect(left).toBeGreaterThan(14 * 60_000); expect(left).toBeLessThanOrEqual(15 * 60_000);
    buckets.clear(); await login('errada-errada-errada'); expect(await h.c.rootAccount.findUniqueOrThrow({ where: { id: 1 } })).toMatchObject({ lockedUntil: lock.lockedUntil, failures: 0 });
    await h.c.rootAccount.update({ where: { id: 1 }, data: { lockedUntil: new Date(Date.now() - 1000) } }); expect((await login(strong)).body.stage).toBe('READY');
  });
  it('a nova senha provisória libera a conta bloqueada', async () => {
    for (let i = 0; i < 5; i++) { buckets.clear(); await login('errada-errada-errada'); }
    const temporary = await h.db.tx((tx) => resetRoot(tx)); buckets.clear(); const r = await login(temporary); expect(r.body.stage).toBe('PASSWORD');
    const c = await enter(r); expect((await c.post('/auth/root/password', { password: strong })).body.stage).toBe('READY');
  });
  it('entrada de outra origem é recusada', async () => expect((await request(h.http).post('/api/auth/root/login').set('Origin', 'https://mal.example').send({ username: 'root', password: 'x' })).body.code).toBe('CSRF'));
  it('segue disponível com o SSO ativo, como conta de emergência', async () => {
    await h.c.ssoConfig.create({ data: { status: 'ACTIVE', idpIssuer: 'x', loginUrl: 'http://127.0.0.1/', tenantId: 'x', certificates: [], claims: {} } });
    expect((await request(h.http).get('/api/auth/options')).body).toMatchObject({ sso: true, root: true });
    expect((await request(h.http).get('/api/auth/me').set('Cookie', cookie)).status).toBe(200);
    buckets.clear(); expect((await login(strong)).body.stage).toBe('READY');
  });
  it('com SSO ativo, o parâmetro do servidor desliga a conta e derruba a sessão', async () => {
    Object.assign(h.env, { BREAKGLASS_ENABLED: false });
    try {
      buckets.clear(); expect((await login(strong)).body.code).toBe('LOGIN_INVALID');
      expect((await request(h.http).get('/api/auth/options')).body).toMatchObject({ sso: true, root: false });
      expect((await request(h.http).get('/api/auth/me').set('Cookie', cookie)).status).toBe(401);
    } finally { Object.assign(h.env, { BREAKGLASS_ENABLED: true }); }
  });
});
