import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MODULES } from '@csd/shared';
import { CONTROLLERS } from '../src/app.js';
import { AuditService } from '../src/admin/audit.service.js';
import { buckets, REAUTH, RULE, type Rule } from '../src/auth/guard.js';
import { loadEnv } from '../src/core/env.js';
import { type Client, createHarness, type Harness, kit, type Login } from './harness.js';

let h: Harness, k: Awaited<ReturnType<typeof kit>>; const who = {} as Record<Login, Client>;
beforeAll(async () => { h = await createHarness(); k = await kit(h); for (const l of ['admin', 'encarregado', 'cgdp', 'colaborador-a', 'auditoria'] as const) who[l] = await h.login(l); });
beforeEach(() => buckets.clear());
afterAll(() => h.close());

interface Route { method: 'get' | 'post' | 'put' | 'delete'; path: string; rule: Rule | undefined; reauth: boolean }
const routes: Route[] = CONTROLLERS.flatMap((C) => {
  const base = Reflect.getMetadata('path', C) as string, proto = C.prototype as unknown as Record<string, unknown>;
  return Object.getOwnPropertyNames(proto).flatMap((n) => {
    const fn = proto[n] as object; if (n === 'constructor' || typeof fn !== 'function' || !Reflect.hasMetadata('path', fn)) return [];
    const p = Reflect.getMetadata('path', fn) as string, method = RequestMethod[Reflect.getMetadata('method', fn) as number]!.toLowerCase() as Route['method'];
    const path = `/api/${base}/${p}`.replace(/\/+/g, '/').replace(/\/$/, '').replace(/:id/g, '999999').replace(':format', 'csv').replace(':key', base === 'admin' && p.startsWith('param') ? 'deadlines' : 'systems').replace(':module', 'inventory').replace(':field', 'purposes').replace(':kind', 'full');
    return [{ method, path, rule: Reflect.getMetadata(RULE, fn) as Rule | undefined, reauth: Reflect.getMetadata(REAUTH, fn) === true }];
  });
});
const call = (r: Route, c?: Client, csrf = true) => { const t = request(h.http)[r.method](r.path); if (c) t.set('Cookie', c.cookie); if (c && csrf) t.set('X-CSRF-Token', c.csrf); return r.method === 'get' ? t : t.send({}); };
const label = (r: Route) => `${r.method.toUpperCase()} ${r.path}`;
/** Seção 6, escrita à parte do código: módulo, nível e permissão adicional por perfil. */
const LEVEL: Record<string, Partial<Record<(typeof MODULES)[number], number>>> = {
  admin: { dashboard: 2, inventory: 2, lookup: 2, dpia: 2, requests: 2, admin: 2, audit: 1 }, encarregado: { dashboard: 2, inventory: 2, lookup: 2, dpia: 2, requests: 2, admin: 0, audit: 1 }, cgdp: { dashboard: 2, inventory: 2, lookup: 2, dpia: 2, requests: 1 },
  'colaborador-a': { inventory: 2, lookup: 1, dpia: 2 }, auditoria: { dashboard: 1, inventory: 1, lookup: 1, dpia: 1, requests: 1, audit: 1 },
};
const CAPS: Record<string, string[]> = { admin: ['export'], encarregado: ['export', 'reviewInventory', 'approveDpia'], cgdp: ['export', 'reviewInventory'], 'colaborador-a': [], auditoria: ['export'] };

describe('todas as rotas, lidas do código', () => {
  it('há rotas, e toda rota declara a regra de acesso', () => { expect(routes.length).toBeGreaterThan(75); expect(routes.filter((r) => !r.rule).map(label)).toEqual([]); });
  it('rotas públicas são só estas', () => expect(routes.filter((r) => r.rule?.kind === 'public').map(label).sort()).toEqual(['GET /api/auth/login', 'GET /api/auth/options', 'GET /api/auth/saml/metadata', 'GET /api/health', 'POST /api/auth/root/login', 'POST /api/auth/saml/acs']));
  it('sem login, nenhuma responde', async () => { for (const r of routes.filter((x) => x.rule?.kind !== 'public')) { const x = await call(r); expect([x.status, x.body.code], label(r)).toEqual([401, 'UNAUTHENTICATED']); } });
  it('sem token CSRF, nenhuma altera', async () => { for (const r of routes.filter((x) => x.method !== 'get' && x.rule?.kind !== 'public')) { buckets.clear(); expect((await call(r, who.admin, false)).body.code, label(r)).toBe('CSRF'); } });
  it.each(Object.keys(LEVEL))('perfil %s alcança só o previsto', async (l) => {
    for (const r of routes.filter((x) => x.rule?.kind === 'module')) {
      buckets.clear(); const { modules, level, cap } = r.rule!, allowed = modules!.some((m) => (LEVEL[l]![m] ?? 0) >= level!) && (!cap || CAPS[l]!.includes(cap));
      const before = await h.c.auditEvent.count({ where: { action: 'access_denied' } }), x = await call(r, who[l as Login]), denied = (await h.c.auditEvent.count({ where: { action: 'access_denied' } })) > before;
      expect(denied, `${label(r)} ${x.status}`).toBe(!allowed); if (!allowed) expect([x.status, x.body.code], label(r)).toEqual([404, 'NOT_FOUND']);
    }
  });
  it('a rota de decisão de DPIA e a de revisão pedem a permissão própria', () => { expect(routes.find((r) => r.path.endsWith('/decision'))!.rule!.cap).toBe('approveDpia'); expect(routes.find((r) => r.path.endsWith('/review'))!.rule!.cap).toBe('reviewInventory'); });
  it('ações críticas pedem reautenticação', () => { const need = ['PUT /api/admin/matrix', 'POST /api/admin/roles', 'PUT /api/admin/roles/999999', 'DELETE /api/admin/roles/999999', 'PUT /api/admin/groups', 'DELETE /api/admin/groups/999999', 'PUT /api/admin/sso', 'POST /api/admin/sso/test', 'POST /api/admin/sso/activate', 'POST /api/admin/backup/export/full', 'POST /api/admin/backup/restore', 'POST /api/admin/backup/defaults', 'POST /api/audit/export']; expect(routes.filter((r) => need.includes(label(r)) && !r.reauth).map(label)).toEqual([]); expect(routes.filter((r) => need.includes(label(r))).length).toBe(need.length); });
});

describe('trilha', () => {
  it('UPDATE, DELETE e TRUNCATE falham para a aplicação e para o dono do banco', async () => {
    for (const q of ["UPDATE audit_event SET reason = 'x'", 'DELETE FROM audit_event', 'TRUNCATE audit_event']) { await expect(h.c.$executeRawUnsafe(q)).rejects.toThrow(); await expect(h.owner.query(q)).rejects.toThrow(); }
  });
  it('a aplicação não cria nem altera tabelas', async () => { for (const q of ['CREATE TABLE x (i int)', 'ALTER TABLE audit_event DISABLE TRIGGER ALL', 'DROP TABLE activity']) await expect(h.c.$executeRawUnsafe(q)).rejects.toThrow(); });
  it('a conferência aponta o evento alterado por fora', async () => {
    const s = h.service(AuditService); expect((await s.verify()).ok).toBe(true); const e = await h.c.auditEvent.findFirstOrThrow({ skip: 3, orderBy: { id: 'asc' } });
    await h.owner.query('ALTER TABLE audit_event DISABLE TRIGGER USER'); await h.owner.query("UPDATE audit_event SET ip = '9.9.9.9' WHERE id = $1", [String(e.id)]); expect(await s.verify()).toMatchObject({ ok: false, brokenAt: String(e.id) });
    await h.owner.query('UPDATE audit_event SET ip = $2 WHERE id = $1', [String(e.id), e.ip]); await h.owner.query('ALTER TABLE audit_event ENABLE TRIGGER USER'); expect((await s.verify()).ok).toBe(true);
  });
  it('gravações simultâneas mantêm a cadeia', async () => { await Promise.all(Array.from({ length: 25 }, () => who.cgdp.post('/requests'))); expect((await h.service(AuditService).verify()).ok).toBe(true); });
  it('se a trilha falhar, a ação não é concluída', async () => {
    await h.owner.query("CREATE FUNCTION f() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'x'; END $$"); await h.owner.query('CREATE TRIGGER t BEFORE INSERT ON audit_event FOR EACH ROW EXECUTE FUNCTION f()');
    const n = await h.c.dpia.count(), r = await who.cgdp.post('/dpias', k.dpia()); await h.owner.query('DROP TRIGGER t ON audit_event'); expect(r.status).toBe(500); expect(await h.c.dpia.count()).toBe(n);
    expect(JSON.stringify(r.body)).not.toMatch(/RAISE|audit_event|prisma/i); expect(Object.keys(r.body).sort()).toEqual(['code', 'requestId']);
  });
  it('não guarda texto livre, nome, e-mail nem token', async () => {
    const mark = 'TEXTO-LIVRE-UNICO'; await who.cgdp.post('/dpias', k.dpia({ justification: `${mark} com mais de vinte caracteres` })); await who.encarregado.post('/requests', k.request({ description: mark, holderReference: mark, evidenceRef: mark }));
    const { rows } = await h.owner.query("SELECT string_agg(a::text, ' ') t FROM audit_event a"); for (const s of [mark, 'Pessoa do CGDP', '@example.com', who.cgdp.csrf]) expect(rows[0].t).not.toContain(s); expect(rows[0].t).toContain('dpia_created');
  });
  it('consultar a trilha também gera evento, e os filtros funcionam', async () => {
    const n = await h.c.auditEvent.count({ where: { action: 'audit_viewed' } }), r = await who.auditoria.get('/audit?module=dpia&severity=info'); expect(r.body.items.every((e: { module: string }) => e.module === 'dpia')).toBe(true); expect(await h.c.auditEvent.count({ where: { action: 'audit_viewed' } })).toBe(n + 1);
    expect((await who.auditoria.get('/audit?actor=CGDP')).body.items[0].actorName).toBe('Pessoa do CGDP');
  });
  it('arquiva o dia com trava de exclusão', async () => { const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()); expect(await h.service(AuditService).archive(day)).toBeGreaterThan(0); expect([...h.locked.keys()][0]).toBe(`audit/${day.replaceAll('-', '/')}.ndjson`); });
});

describe('entrada maliciosa', () => {
  const evil = ['<script>alert(1)</script>', '"><img src=x onerror=alert(1)>', "'; DROP TABLE activity; --", '{{7*7}}', '${7*7}', '../../etc/passwd'];
  it('texto malicioso volta como texto, em JSON', async () => { for (const [i, s] of evil.entries()) { const r = await who.encarregado.post('/requests', k.request({ description: s })), g = await who.encarregado.get(`/requests/${r.body.id}`); expect(g.body.description, String(i)).toBe(s); expect(g.headers['content-type']).toContain('application/json'); expect(g.headers['x-content-type-options']).toBe('nosniff'); } });
  it('busca com injeção não quebra nem retorna tudo', async () => { for (const s of ["' OR '1'='1", '%', '_', '\\']) { const e = encodeURIComponent(s); expect((await who.cgdp.get(`/inventory?q=${e}`)).status).toBe(200); expect((await who.cgdp.get(`/dpias?q=${e}`)).body.total).toBe(0); expect((await who.auditoria.get(`/audit?q=${e}`)).status).toBe(200); } });
  it('recusa caractere de controle, texto gigante, JSON inválido e campo extra', async () => {
    for (const d of ['a\u0000b', 'a\u001b[31m', 'x'.repeat(2001)]) expect((await who.encarregado.post('/requests', k.request({ description: d }))).status).toBe(422);
    expect((await who.encarregado.post('/requests', k.request({ __proto__: null, isAdmin: true }))).status).toBe(422); expect((await request(h.http).post('/api/requests').set('Cookie', who.encarregado.cookie).set('X-CSRF-Token', who.encarregado.csrf).set('Content-Type', 'application/json').send('{"a":')).status).toBe(400);
    expect((await who.encarregado.post('/requests', { x: 'x'.repeat(1_100_000) })).status).toBe(413);
  });
  it('token CSRF de outra pessoa não serve', async () => expect((await h.client(who.cgdp.cookie, who.admin.csrf).post('/dpias', k.dpia())).body.code).toBe('CSRF'));
  it('limita o excesso de requisições', async () => { const r = []; for (let i = 0; i < 65; i++) r.push((await request(h.http).post('/api/auth/saml/acs').type('form').send({})).status); expect(r).toContain(429); });
  it('cabeçalhos de segurança', async () => {
    const r = await request(h.http).get('/api/health'), x = r.headers; expect(x['content-security-policy']).toContain("default-src 'none'"); expect(x['content-security-policy']).not.toContain('unsafe'); expect(x['strict-transport-security']).toBeTruthy(); expect(x['x-frame-options']).toBe('DENY'); expect(x['referrer-policy']).toBe('no-referrer'); expect(x['permissions-policy']).toBeTruthy(); expect(x['x-powered-by']).toBeUndefined(); expect(x['access-control-allow-origin']).toBeUndefined(); expect(x['cache-control']).toBe('no-store');
  });
});

describe('partida segura', () => {
  const ok = { APP_ENV: 'PRD', APP_BASE_URL: 'https://privacy.example', DATABASE_URL: 'postgresql://a:b@c/d?sslmode=verify-full', CONFIG_ENCRYPTION_KEY: `k1:${Buffer.alloc(32, 1).toString('base64')}`, SESSION_SECRET: 'x'.repeat(40), S3_REGION: 'r', S3_BUCKET: 'b', AUDIT_BUCKET: 'a' };
  it('aceita a configuração completa', () => expect(loadEnv(ok).APP_ENV).toBe('PRD'));
  it.each([['sem segredo', { SESSION_SECRET: '' }], ['chave curta', { CONFIG_ENCRYPTION_KEY: 'k1:YQ==' }], ['http', { APP_BASE_URL: 'http://privacy.example' }], ['banco sem TLS verificado', { DATABASE_URL: 'postgresql://a:b@c/d' }], ['TLS desligado', { NODE_TLS_REJECT_UNAUTHORIZED: '0' }], ['modo sem login', { AUTH_MODE: 'dev' }], ['root sem ADR', { BREAKGLASS_ENABLED: 'true' }], ['DEV fora de localhost', { APP_ENV: 'DEV' }]])('não sobe: %s', (_n, o) => expect(() => loadEnv({ ...ok, ...o })).toThrow(/Configuração/));
});

describe('textos', () => {
  it('toda ação da trilha e todo código de erro do servidor têm texto nos dicionários', async () => {
    const { readdirSync, readFileSync } = await import('node:fs'), { dictionaries } = await import('@csd/shared'), root = new URL('../src/', import.meta.url);
    const src = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && !f.startsWith('generated')).map((f) => readFileSync(new URL(f, root), 'utf8')).join('\n'), keys = Object.keys(dictionaries['pt-BR']);
    const actions = [...src.matchAll(/action: ([^,\n]+?)(?:,| \})/g)].flatMap((m) => [...m[1]!.matchAll(/'([a-z]+_[a-z_]+|login|logout|reauth)'/g)].map((x) => x[1]!)), codes = [...src.matchAll(/(?:refuse|AppError)\('([A-Z_]+)'/g)].map((m) => m[1]!);
    expect(actions.length).toBeGreaterThan(60); expect([...new Set(actions)].filter((a) => !keys.includes(`audit.action.${a}`))).toEqual([]); expect([...new Set(codes)].filter((c) => !keys.includes(`error.${c}`))).toEqual([]);
  });
});
