import request, { type Response, type Test } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditService } from '../src/admin/audit.service.js';
import { buckets } from '../src/auth/guard.js';
import { type Client, createHarness, dep, type Harness, kit } from './harness.js';
import { type CodeRoute, codeRoutes, fill } from './routes.js';

/** OWASP Top 10:2025 sobre todas as rotas, lidas do código. A parte vista pelo navegador fica em e2e/tests/3-owasp.spec.ts. */
let h: Harness, k: Awaited<ReturnType<typeof kit>>, admin: Client, dpo: Client, grc: Client, owner: Client; const ids: Record<string, number> = {};
beforeAll(async () => {
  h = await createHarness(); k = await kit(h); admin = await h.login('admin', { reauth: true }); dpo = await h.login('encarregado', { reauth: true }); [grc, owner] = await Promise.all([h.login('riscos', { reauth: true }), h.login('gestor-a', { reauth: true })]);
  ids.activities = (await dpo.post('/inventory/activities', k.activity(await dep(h, 'A')))).body.id; ids.dpias = await k.sent(dpo); ids.requests = (await dpo.post('/requests', k.request())).body.id;
});
afterAll(() => h.close());
const label = (r: CodeRoute, x = '') => `${r.method.toUpperCase()} ${r.path} ${x}`, open = (r: CodeRoute) => r.rule?.kind === 'public';
/** O que nenhuma resposta pode mostrar: pilha, arquivo, consulta, biblioteca, estrutura do banco. */
const LEAK = /node_modules|\/src\/|\.ts:|\bat \w+ \(|prisma|postgres|SELECT |syntax error|relation "|ECONN|stack/i;
const send = (r: CodeRoute, url: string, body?: unknown, type = 'application/json'): Test => { const c = r.rule?.cap === 'analyzeRisk' ? grc : r.rule?.cap === 'acceptRisk' ? owner : r.rule?.cap === 'approveDpia' || r.rule?.cap === 'reviewInventory' ? dpo : admin, t = request(h.http)[r.method](url).set('Cookie', c.cookie).set('X-CSRF-Token', c.csrf).redirects(0); return r.method === 'get' || body === undefined ? t : t.set('Content-Type', type).send(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
const safe = (x: Response, at: string) => { expect(x.status, `${at}: ${x.text}`).toBeLessThan(500); if (x.status >= 400) { expect(Object.keys(x.body).filter((f) => !['code', 'requestId', 'details'].includes(f)), at).toEqual([]); expect(x.text, at).not.toMatch(LEAK); } };
const each = async (list: CodeRoute[], fn: (r: CodeRoute) => Promise<void>) => {
  for (const r of list) {
    buckets.clear(); await fn(r);
    // A rota de saída encerra a sessão usada. As seguintes precisam ser testadas com sessão válida.
    if ((await admin.get('/auth/me')).status !== 200) admin = await h.login('admin', { reauth: true });
  }
};
/** Exportações, conferência e saída não têm corpo. O retorno do SAML recusa e redireciona para a entrada. */
const NO_BODY = ['POST /api/admin/backup/export-department/:id', 'POST /api/admin/backup/export/:kind', 'POST /api/admin/lists/export', 'POST /api/audit/export', 'POST /api/audit/verify', 'POST /api/auth/logout', 'POST /api/auth/saml/acs', 'POST /api/inventory/export/:format'];
const EVIL = ["' OR '1'='1", '1; DROP TABLE activity; --', '1 UNION SELECT hash FROM audit_event', '<script>alert(1)</script>', '../../../../etc/passwd', '${7*7}{{7*7}}', '\u0000', '-1', '1e9', '99999999999999999999', '%', 'constructor', '__proto__'];

describe('A01 e A05: endereço, consulta e corpo maliciosos em toda rota', () => {
  it('parâmetro no endereço', async () => {
    const list = codeRoutes.filter((r) => r.path.includes(':')); expect(list.length).toBeGreaterThan(25);
    await each(list, async (r) => { await Promise.all(EVIL.map(async (e) => { const x = await send(r, r.path.replace(/:\w+/g, () => encodeURIComponent(e)), {}); safe(x, label(r, e)); expect([400, 404, 422], label(r, e)).toContain(x.status); })); });
  });
  it('consulta: valor malicioso, repetido, aninhado e nome inventado', async () => {
    await each(codeRoutes, async (r) => { await Promise.all([`q=${encodeURIComponent(EVIL[0]!)}`, 'page=-1&size=99999999', 'q[$ne]=1', 'q=a&q=b', '__proto__[x]=1', 'status=%00', 'digest=zz&confirmation=%00', 'returnTo=//externo.example'].map(async (q) => safe(await send(r, `${fill(r.path)}?${q}`, {}), label(r, q)))); });
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });
  it('corpo: tipo trocado, campo a mais, protótipo, lista, texto e nulo', async () => {
    const bodies: [string, unknown][] = [['campo a mais', { isAdmin: true, roleId: 1, userId: 1 }], ['protótipo', '{"__proto__":{"admin":true},"constructor":{"prototype":{"admin":true}}}'], ['lista', [1, 2]], ['texto', '"x"'], ['nulo', 'null'], ['JSON inválido', '{"a":'], ['tipos trocados', { name: { $gt: '' }, version: "1' OR 1=1", ids: ['1;--'], value: EVIL[0], confirmation: [] }]];
    await each(codeRoutes.filter((r) => r.method !== 'get'), async (r) => { await Promise.all([...bodies.map(async ([n, b]) => safe(await send(r, fill(r.path), b), label(r, n))), ...['text/csv', 'application/octet-stream', 'image/png', 'text/xml', 'application/x-www-form-urlencoded'].map(async (t) => safe(await send(r, fill(r.path), 'a;b\r\n=1+1;"', t), label(r, t)))]); });
    // Rotas que aceitam o pedido mesmo com campo inventado: não leem o corpo, então nada dele tem efeito.
    const accepted: string[] = [], roles = await h.c.role.count(); await each(codeRoutes.filter((r) => r.method !== 'get'), async (r) => { if ((await send(r, fill(r.path), { isAdmin: true, inventado: 1 })).status < 400) accepted.push(label(r).trim()); });
    expect(accepted.sort()).toEqual(NO_BODY);
    expect(({} as Record<string, unknown>).admin).toBeUndefined(); expect(await h.c.role.count()).toBe(roles); expect((await admin.get('/auth/me')).status).toBe(200);
  });
  it('texto em campos de escrita volta como foi digitado, e a planilha neutraliza a fórmula', async () => {
    const evil = '=HYPERLINK("http://externo.example","x")'; const id = (await dpo.post('/inventory/activities', k.activity(await dep(h, 'A'), { name: evil, description: '<img src=x onerror=alert(1)>' }))).body.id as number;
    expect((await dpo.get(`/inventory/activities/${id}`)).body).toMatchObject({ name: evil.toUpperCase(), description: '<img src=x onerror=alert(1)>' });
    const x = (await dpo.post('/inventory/export/csv')).body.id as string, csv = (await dpo.get(`/exports/${x}/file`)).text; expect(csv).toContain("'=HYPERLINK"); expect(csv).not.toMatch(/(^|;|")=HYPERLINK/m);
  });
});

describe('A01: verbo e endereço alternativos não contornam a regra', () => {
  it('verbo não previsto não responde, e cabeçalho não troca o verbo', async () => {
    const known = new Set(codeRoutes.map((r) => `${r.method} ${r.path}`));
    await each([...new Map(codeRoutes.map((r) => [r.path, r])).values()], async (r) => { for (const m of ['get', 'post', 'put', 'delete'] as const) if (!codeRoutes.some((x) => x.method === m && new RegExp(`^${x.path.replace(/:\w+/g, '[^/]+')}$`).test(fill(r.path)))) { expect(known.has(`${m} ${r.path}`)).toBe(false); expect((await send({ ...r, method: m }, fill(r.path), {})).status, `${m} ${r.path}`).toBe(404); } });
    const x = await request(h.http).get(`/api/dpias/${ids.dpias}`).set('Cookie', dpo.cookie).set('X-HTTP-Method-Override', 'DELETE'); expect(x.status).toBe(200); expect((await dpo.get(`/dpias/${ids.dpias}`)).status).toBe(200);
  });
  it('TRACE, PATCH e OPTIONS não revelam nada', async () => { for (const m of ['patch', 'options', 'trace'] as const) { const x = await request(h.http)[m]('/api/dpias'); expect(x.status, m).toBeGreaterThanOrEqual(400); expect(x.text ?? '').not.toContain('__Host-'); } });
  it('maiúsculas, barra dupla, ponto e codificação no endereço exigem sessão do mesmo modo', async () => { for (const u of ['/api/ADMIN/users', '/api/admin/users/', '/api//admin/users', '/api/./admin/users', '/api/x/../admin/users', '/api/%61dmin/users', '/api/admin/users;x=1', '/api/admin/users%2f', '/API/admin/users']) { const x = await request(h.http).get(u); expect([401, 404], `${u} ${x.status}`).toContain(x.status); expect(x.text).not.toContain('email'); } });
});

describe('A02: configuração, em toda rota e em todo tipo de resposta', () => {
  it('cabeçalhos presentes na resposta certa, na recusa e no erro', async () => {
    await each(codeRoutes, async (r) => {
      for (const x of [await send(r, fill(r.path), {}), await request(h.http)[r.method](fill(r.path)).redirects(0)]) {
        const at = label(r, String(x.status)); expect(x.headers['content-security-policy'], at).toMatch(/default-src 'none'.*frame-ancestors 'none'/); expect(x.headers['x-content-type-options'], at).toBe('nosniff'); expect(x.headers['x-frame-options'], at).toBe('DENY'); expect(x.headers['strict-transport-security'], at).toBeTruthy(); expect(x.headers['x-request-id'], at).toBeTruthy(); expect(x.headers['x-powered-by'], at).toBeUndefined(); expect(x.headers['access-control-allow-origin'], at).toBeUndefined();
        if (x.status !== 200 || r.path !== '/api/brand/:slot') expect(x.headers['cache-control'], at).toBe('no-store');
        for (const c of (x.headers['set-cookie'] as unknown as string[] | undefined) ?? []) { expect(c, at).toMatch(/^__Host-/); expect(c, at).toMatch(/HttpOnly/i); expect(c, at).toMatch(/Secure/i); expect(c, at).toMatch(/SameSite=(Strict|Lax|None)/i); expect(c, at).toMatch(/Path=\//i); expect(c, at).not.toMatch(/Domain=/i); }
      }
    });
  });
  it('origem externa não recebe permissão de leitura', async () => { const x = await request(h.http).get('/api/dpias').set('Origin', 'https://externo.example').set('Cookie', dpo.cookie); expect(x.headers['access-control-allow-origin']).toBeUndefined(); expect(x.headers['cross-origin-resource-policy']).toBe('same-origin'); });
  it('arquivos de configuração e de código não são servidos', async () => { for (const u of ['/.env', '/.git/config', '/package.json', '/api/.env', '/api/docs', '/api/swagger', '/api/metrics', '/server-status', '/api/debug']) expect((await request(h.http).get(u)).status, u).toBe(404); });
});

describe('A07: sessão', () => {
  it('cookie inventado, alterado ou de sessão encerrada não entra', async () => {
    const c = await h.login('cgdp'); expect((await c.get('/dpias')).status).toBe(200);
    for (const v of ['__Host-csd_session=x', `${c.cookie}x`, c.cookie.slice(0, -3), '__Host-csd_session=', `__Host-csd_session=${(await h.c.session.findFirstOrThrow({ where: { userId: c.userId } })).id}`]) expect((await request(h.http).get('/api/dpias').set('Cookie', v)).status, 'cookie alterado').toBe(401);
    await c.post('/auth/logout'); expect((await c.get('/dpias')).status).toBe(401);
  });
  it('cada entrada gera sessão nova, e o valor enviado antes não é aproveitado', async () => { const a = await h.login('auditoria'), b = await h.login('auditoria'); expect(a.cookie).not.toBe(b.cookie); const s = await h.start('/api/auth/login', '__Host-csd_session=escolhida-por-outro'); expect(s.browser).not.toContain('escolhida-por-outro'); });
  it('depois da entrada, só volta para endereço do próprio sistema', async () => { for (const to of ['https://externo.example', '//externo.example', '/\\externo.example', 'javascript:alert(1)', '/%0d%0aSet-Cookie:x=1', '\\\\externo.example']) { const s = await h.start(`/api/auth/login?returnTo=${encodeURIComponent(to)}`); if (!s.id) { expect(s.location ?? '').not.toContain('externo'); continue; } const x = await h.acs(h.respond(s.id, (await import('./harness.js')).person('cgdp')), s.browser), out = `${x.headers.location ?? ''} ${x.text}`; expect(out, to).not.toMatch(/externo\.example|javascript:alert/); } });
});

describe('A06, A08 e A10: regra, integridade e falha', () => {
  it('a mesma decisão enviada duas vezes ao mesmo tempo vale uma vez', async () => { const other = await h.login('cgdp'), id = await k.sent(other, { activityName: 'Atividade E' }), v = (await dpo.get(`/dpias/${id}`)).body.version as number; const r = await Promise.all(Array.from({ length: 4 }, () => dpo.post(`/dpias/${id}/decision`, { decision: 'APPROVE', version: v }))); const ok = r.filter((x) => x.status === 200).length; expect(ok).toBeLessThanOrEqual(1); expect(r.every((x) => x.status < 500)).toBe(true); });
  it('banco fora do ar: nada é liberado e nada interno aparece', async () => {
    const real = h.c.session.findUnique; Object.defineProperty(h.c.session, 'findUnique', { configurable: true, value: async () => { throw new Error('connect ECONNREFUSED 10.0.0.1:5432'); } }); let x: Response | undefined; try { x = await dpo.get('/dpias'); } finally { Object.defineProperty(h.c.session, 'findUnique', { configurable: true, value: real }); }
    expect(x!.status).toBe(500); expect(Object.keys(x!.body).sort()).toEqual(['code', 'requestId']); expect(x!.text).not.toMatch(LEAK);
  });
  it('depois de todo o ataque, a trilha confere e os registros continuam lá', async () => { expect((await h.service(AuditService).verify()).ok).toBe(true); for (const [n, id] of Object.entries(ids)) expect((await dpo.get(n === 'activities' ? `/inventory/activities/${id}` : `/${n}/${id}`)).status, n).toBe(200); expect(codeRoutes.filter(open).length).toBe(8); });
});
