import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { type APIRequestContext, type Browser, expect, type Page, test } from '@playwright/test';
import { EVIL, login, state } from './helpers.js';
import { SCREENS } from './pages.js';

/** OWASP Top 10:2025, tela por tela. O resultado de cada item vai para test-results/owasp e vira docs/owasp-por-tela.md. */
const OUT = fileURLToPath(new URL('../test-results/owasp/', import.meta.url)), DENIED = 'Esta página não existe ou você não tem acesso a ela.';
const as = async (b: Browser, user: string): Promise<Page> => (await b.newContext({ storageState: state(user) })).newPage();
const csrf = async (r: APIRequestContext) => ((await (await r.get('/api/auth/me')).json()) as { csrfToken: string }).csrfToken;
const ready = async (p: Page) => { await expect(p.locator('h1').first()).toBeVisible(); await expect(p.getByText('Carregando', { exact: true })).toHaveCount(0); };
/** Respostas da API com dados, fora as públicas. */
const data = (p: Page): string[] => { const l: string[] = []; p.on('response', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/') && r.ok() && !/^\/api\/(brand|auth\/(options|me)|counters|notifications)/.test(u.pathname)) l.push(u.pathname); }); return l; };
/** Nada do texto malicioso virou marcação ou código. */
const inert = async (p: Page, at: string) => expect(await p.evaluate(() => ({ ran: '__xss' in window, img: document.querySelectorAll('img[src="x"], img[src="X"], [onerror], [onload], [onclick]').length, inline: [...document.scripts].filter((s) => !s.src).length })), at).toEqual({ ran: false, img: 0, inline: 0 });

test('toda tela do sistema está nesta conferência', () => {
  const src = readFileSync(new URL('../../apps/web/src/app.tsx', import.meta.url), 'utf8').split('createBrowserRouter')[2]!, routes = [...src.matchAll(/(?:path: |page\()'([^']+)'/g)].map((m) => m[1]!).filter((r) => !['*', '/entrar'].includes(r));
  expect(routes.length).toBeGreaterThan(20); expect(routes.sort()).toEqual(SCREENS.map((s) => s.route).sort());
});

for (const s of SCREENS) test(`${s.name} (${s.route})`, async ({ browser }) => {
  test.setTimeout(90_000); const done: Record<string, string> = {}, item = (id: string, what: string, fn: () => Promise<void>) => test.step(`${id} ${what}`, async () => { await fn(); done[id] = done[id] ? `${done[id]}; ${what}` : what; });
  const page = await as(browser, s.user), problems: string[] = [], external: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); }); page.on('request', (r) => { if (!r.url().startsWith('http://localhost:3200/') && !r.url().startsWith('data:')) external.push(r.url()); });

  await item('A01', 'sem sessão não abre', async () => { const p = await (await browser.newContext()).newPage(), got = data(p); await p.goto(s.url); await expect(p).toHaveURL(/\/entrar/); expect(got).toEqual([]); expect((await p.request.get(`/api${s.api}`)).status()).toBe(401); await p.context().close(); });
  if (s.other) await item('A01', 'pessoa sem acesso não abre', async () => {
    const p = await as(browser, s.other!), got = data(p); await p.goto(s.url);
    // O painel não existe para o Colaborador: a entrada leva ao Inventário.
    if (s.route === '/') await expect(p).toHaveURL(/\/inventario/); else { await expect(p.getByText(DENIED)).toBeVisible(); expect(got.filter((u) => !u.endsWith('/form'))).toEqual([]); }
    if (s.api !== '/auth/me' && !s.api.endsWith('/inventory/form') && !s.api.endsWith('/dpias/form') && !(s.route === '/titulares/nova')) expect((await p.request.get(`/api${s.api}`)).status()).toBe(404);
    await p.context().close();
  }); else await item('A01', 'mostra só o que é da pessoa ou do departamento dela', async () => { const p = await as(browser, 'colaborador-b'); await p.goto(s.url); await ready(p); await expect(p.getByText(/CONTROLE FICTÍCIO|PONTO FICTÍCIO|TIT-0001/)).toHaveCount(0); await p.context().close(); });
  if (s.action) await item('A06', 'ação direta na API, por quem não pode, é recusada', async () => {
    const [method, path, who] = s.action!, p = await as(browser, who), h = { 'X-CSRF-Token': await csrf(p.request) };
    expect((await p.request.fetch(`/api${path}`, { method, data: {}, headers: h })).status(), 'sem permissão').toBe(404);
    expect(((await (await page.request.fetch(`/api${path}`, { method, data: {}, headers: { 'X-CSRF-Token': 'inventado' } })).json()) as { code: string }).code, 'sem token').toBe('CSRF'); done.A01 += '; ação sem token CSRF recusada'; await p.context().close();
  });

  const res = (await page.goto(s.url))!; await ready(page);
  await item('A02', 'cabeçalhos, sem erro no console e sem recurso barrado', async () => {
    const h = res.headers(); expect(h['content-security-policy']).toContain("default-src 'none'"); expect(h['content-security-policy']).not.toContain('unsafe'); expect(h['x-frame-options']).toBe('DENY'); expect(h['x-content-type-options']).toBe('nosniff'); expect(h['strict-transport-security']).toBeTruthy(); expect(h['referrer-policy']).toBe('no-referrer'); expect(h['x-powered-by']).toBeUndefined(); expect(problems).toEqual([]);
  });
  await item('A03', 'só código servido pelo próprio sistema', async () => { expect(external).toEqual([]); expect(await page.evaluate(() => [...document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>('script, link')].map((e) => ('src' in e ? e.src : e.href)).filter((u) => new URL(u, location.href).origin !== location.origin))).toEqual([]); });
  await item('A04', 'sessão fora do alcance do código da tela e nada sensível no navegador', async () => {
    const token = await csrf(page.request); expect(await page.evaluate(() => document.cookie)).toBe(''); const kept = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }])); expect(kept).not.toContain(token); expect(kept).not.toMatch(/@example\.com|session|FICTÍCIO/i);
    for (const c of (await page.context().cookies()).filter((x) => x.name.startsWith('__Host-'))) expect([c.httpOnly, c.secure, c.name]).toEqual([true, true, c.name]); expect(res.headers()['cache-control']).toBe('no-store');
  });
  await item('A05', 'texto malicioso gravado e no endereço não vira código', async () => {
    await inert(page, 'gravado'); const x = encodeURIComponent(EVIL); for (const q of [`?q=${x}&aba=${x}&erro=${x}&itemId=${x}&page=${x}&status=${x}&dimension=${x}`, `?aba=__proto__&page=-1#${x}`]) { await page.goto(s.url + q); await expect(page.locator('h1').first()).toBeVisible(); await inert(page, q.slice(0, 20)); }
    expect(problems.filter((m) => !/status of (400|422|404)/.test(m))).toEqual([]);
  });
  if (s.action && s.action[0] !== 'DELETE') await item('A08', 'dado adulterado na requisição é recusado', async () => { const [method, path] = s.action!, r = await page.request.fetch(`/api${path}${path.includes('?') ? '&' : '?'}inventado=1`, { method, data: { isAdmin: true, version: -1 }, headers: { 'X-CSRF-Token': await csrf(page.request) } }); expect([403, 404, 409, 413, 422], `${path} ${r.status()}`).toContain(r.status()); });
  await item('A09', 'recusa registrada na trilha com pessoa, origem e código da ocorrência', async () => {
    const who = s.action?.[2] ?? s.other ?? 'colaborador-b', p = await as(browser, who), path = s.action?.[1] ?? '/admin/users', r = await p.request.fetch(`/api${path}`, { method: s.action?.[0] ?? 'GET', data: s.action ? {} : undefined, headers: { 'X-CSRF-Token': await csrf(p.request) } }), id = r.headers()['x-request-id']!, me = ((await (await p.request.get('/api/auth/me')).json()) as { userId: number }).userId;
    const a = await as(browser, 'auditoria'), l = ((await (await a.request.get(`/api/audit?q=${id}`)).json()) as { items: { action: string; result: string; actorUserId: number; ip: string; userAgent: string; httpStatus: number; route: string }[] }).items;
    expect(l).toHaveLength(1); expect(l[0]).toMatchObject({ result: 'denied', actorUserId: me, httpStatus: r.status() }); expect(l[0]!.ip).toBeTruthy(); expect(l[0]!.userAgent).toBeTruthy(); await p.context().close(); await a.context().close();
  });
  await item('A10', 'falha do servidor e queda da rede mostram mensagem clara, sem detalhe interno', async () => {
    const p = await as(browser, s.user), at = (u: URL) => u.pathname === `/api${s.api}`; let mode: 'erro' | 'rede' = 'erro'; const broken: string[] = []; p.on('pageerror', (e) => broken.push(e.message));
    await p.route(at, (r) => (mode === 'rede' ? r.abort() : r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'INTERNAL', requestId: 'ocorrencia-1', details: 'at Object.<anonymous> (/srv/app.js:1:1)' }) })));
    await p.goto(s.url); await expect(p.getByText(/O sistema não conseguiu concluir a ação.*ocorrencia-1/).first()).toBeVisible(); expect(await p.locator('body').innerText()).not.toMatch(/app\.js|undefined|\[object|TypeError/);
    mode = 'rede'; await p.goto(s.url); await expect(p.getByText('Não foi possível falar com o servidor.').first()).toBeVisible(); expect(broken).toEqual([]); await p.context().close();
  });
  await item('A07', 'depois da saída, a tela não abre nem volta pelo histórico', async () => {
    const c = await browser.newContext(), p = await c.newPage(); await login(p, s.user, s.url); await ready(p); const old = await c.cookies(); await p.request.post('/api/auth/logout', { data: {}, headers: { 'X-CSRF-Token': await csrf(p.request) } });
    await p.goto('/entrar'); await p.goBack(); await expect(p).toHaveURL(/\/entrar/); await c.addCookies(old); expect((await p.request.get(`/api${s.api}`)).status(), 'cookie antigo').toBe(401); await c.close();
  });
  mkdirSync(OUT, { recursive: true }); writeFileSync(`${OUT}${SCREENS.indexOf(s)}.json`, JSON.stringify({ name: s.name, route: s.route, done }));
});

test('Entrada (/entrar)', async ({ page }) => {
  const done: Record<string, string> = {}, problems: string[] = []; page.on('pageerror', (e) => problems.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/status of 401/.test(m.text())) problems.push(m.text()); }); const external: string[] = []; page.on('request', (r) => { if (!r.url().startsWith('http://localhost:3200/')) external.push(r.url()); });
  const res = (await page.goto('/entrar'))!; await expect(page.getByRole('link', { name: 'Entrar com a Microsoft' })).toBeVisible();
  const h = res.headers(); expect(h['content-security-policy']).toContain("frame-ancestors 'none'"); expect(h['x-frame-options']).toBe('DENY'); expect(problems).toEqual([]); done.A02 = 'cabeçalhos, sem erro no console e sem recurso barrado';
  expect(external).toEqual([]); done.A03 = 'só código servido pelo próprio sistema';
  expect(await page.evaluate(() => document.cookie + JSON.stringify({ ...sessionStorage }))).toBe('{}'); done.A04 = 'nada sensível no navegador';
  const evil = encodeURIComponent(EVIL); await page.goto(`/entrar?erro=${evil}&saiu=${evil}`); await expect(page.locator('h1')).toBeVisible(); await inert(page, 'entrada'); expect(problems).toEqual([]); done.A05 = 'texto malicioso no endereço não vira código';
  for (const to of ['https://externo.example', '//externo.example', '/\\externo.example', 'javascript:alert(1)']) { await page.goto(`/entrar?returnTo=${encodeURIComponent(to)}`); expect(await page.getByRole('link', { name: 'Entrar com a Microsoft' }).getAttribute('href')).toBe('/api/auth/login?returnTo=%2F'); } done.A01 = 'depois da entrada, só volta para o próprio sistema';
  // A conta de emergência fica recolhida e não aceita senha padrão.
  await expect(page.getByLabel('Senha')).toBeHidden(); await page.getByText('Conta de emergência').click(); await expect(page.getByLabel('Senha')).toBeVisible(); const r = await page.request.post('/api/auth/root/login', { data: { username: 'root', password: 'root' } }); expect(r.status()).toBeGreaterThanOrEqual(400); expect(await r.text()).not.toContain('csrfToken'); done.A07 = 'conta de emergência recolhida e sem senha padrão; retorno do Entra ID inventado é recusado';
  const acs = await page.request.post('/api/auth/saml/acs', { form: { SAMLResponse: 'PHg+PC94Pg==' }, maxRedirects: 0 }); expect(acs.headers()['set-cookie'] ?? '').not.toMatch(/csd_session=[^;]/); done.A08 = 'resposta sem assinatura é recusada';
  await page.context().clearCookies(); await login(page, 'auditoria', '/administracao/trilha'); const l = ((await (await page.request.get(`/api/audit?q=${acs.headers()['x-request-id']}`)).json()) as { items: { action: string; ip: string }[] }).items; expect(l.map((e) => e.action)).toEqual(['login_failure']); expect(l[0]!.ip).toBeTruthy(); done.A09 = 'entrada recusada fica na trilha, com origem';
  await page.context().clearCookies(); await page.route('**/api/auth/options', (x) => x.fulfill({ status: 500, contentType: 'application/json', body: '{"code":"INTERNAL","requestId":"ocorrencia-1"}' })); await page.goto('/entrar'); await expect(page.getByText(/ocorrencia-1/)).toBeVisible(); done.A10 = 'falha do servidor mostra mensagem clara';
  mkdirSync(OUT, { recursive: true }); writeFileSync(`${OUT}99.json`, JSON.stringify({ name: 'Entrada', route: '/entrar', done }));
});
