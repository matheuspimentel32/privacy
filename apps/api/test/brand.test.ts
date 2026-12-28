import { deflateSync } from 'node:zlib';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Client, createHarness, type Harness, kit } from './harness.js';
import { chunk, ihdr, pixels, png, SIG } from './png.js';

let h: Harness, admin: Client, dpo: Client;
beforeAll(async () => { h = await createHarness(); await kit(h); admin = await h.login('admin', { reauth: true }); dpo = await h.login('encarregado', { reauth: true }); });
afterAll(() => h.close());
const send = (c: Client, body: Buffer | string, type = 'image/png', q = 'dark=false') => request(h.http).put(`/api/admin/brand/logo?${q}`).set('Cookie', c.cookie).set('X-CSRF-Token', c.csrf).set('Content-Type', type).send(body);
const end = chunk('IEND', Buffer.alloc(0)), data = (b: Buffer) => chunk('IDAT', deflateSync(b));

describe('logotipo', () => {
  it('sem envio, a tela usa o nome por extenso', async () => { expect((await request(h.http).get('/api/brand')).body).toEqual({ logo: null, symbol: null }); expect((await request(h.http).get('/api/brand/logo')).status).toBe(404); expect((await admin.del('/admin/brand/logo')).status).toBe(404); });
  it('envio, entrega antes da entrada no sistema, troca e remoção, com registro na trilha', async () => {
    const r = await send(admin, png()); expect(r.status).toBe(200); expect(r.body.logo).toMatchObject({ width: 120, height: 40, dark: false });
    const g = await request(h.http).get('/api/brand/logo').buffer(true); expect(g.status).toBe(200); expect(g.headers).toMatchObject({ 'content-type': 'image/png', 'x-content-type-options': 'nosniff', 'content-disposition': 'inline; filename="logotipo.png"' }); expect(g.headers['content-security-policy']).toContain("default-src 'none'"); expect((g.body as Buffer).subarray(0, 8).equals(SIG)).toBe(true);
    const s = await send(admin, png(200, 50, 30), 'image/png', 'dark=true'); expect(s.body.logo.version).not.toBe(r.body.logo.version); expect(s.body.logo.dark).toBe(true); expect(await h.c.brandLogo.count()).toBe(1);
    expect((await admin.del('/admin/brand/logo')).status).toBe(204); expect((await request(h.http).get('/api/brand')).body.logo).toBeNull();
    const l = await h.c.auditEvent.findMany({ where: { entityType: 'brand_logo' }, orderBy: { id: 'asc' } }); expect(l.map((e) => e.action)).toEqual(['logo_changed', 'logo_changed', 'logo_removed']); expect(l[1]).toMatchObject({ before: { width: 120 }, after: { width: 200, dark: true }, actorUserId: admin.userId });
  });
  it('o símbolo é um espaço próprio: um não troca nem apaga o outro, e não há terceiro', async () => {
    const put = (slot: string, b: Buffer) => request(h.http).put(`/api/admin/brand/${slot}?dark=true`).set('Cookie', admin.cookie).set('X-CSRF-Token', admin.csrf).set('Content-Type', 'image/png').send(b);
    expect((await put('logo', png(200, 50))).status).toBe(200); const both = (await put('symbol', png(40, 40))).body; expect(both).toMatchObject({ logo: { width: 200 }, symbol: { width: 40, dark: true } });
    expect((await request(h.http).get('/api/brand/symbol')).headers['content-type']).toBe('image/png'); expect((await admin.del('/admin/brand/logo')).status).toBe(204); expect((await request(h.http).get('/api/brand')).body).toMatchObject({ logo: null, symbol: { width: 40 } });
    expect((await h.c.auditEvent.findFirstOrThrow({ where: { action: 'logo_changed' }, orderBy: { id: 'desc' } })).entityId).toBe('symbol'); expect((await admin.del('/admin/brand/symbol')).status).toBe(204);
    expect((await put('outro', png())).status).toBe(422); expect((await request(h.http).get('/api/brand/outro')).status).toBe(422); await expect(h.owner.query("INSERT INTO brand_logo (id, content, sha256, width, height, updated_at) VALUES (3, '\\x00', 'x', 20, 20, now())")).rejects.toThrow(/brand_logo_slot/);
  });
  it('guarda só a imagem: metadados, texto e sobra do arquivo são descartados', async () => {
    expect((await send(admin, png(60, 20, 90, [chunk('tEXt', Buffer.from('Author\0SEGREDO-NO-ARQUIVO')), chunk('eXIf', Buffer.from('LOCALIZACAO'))], Buffer.from('<script>alert(1)</script>')))).status).toBe(200);
    const raw = Buffer.from((await h.c.brandLogo.findFirstOrThrow()).content).toString('latin1'); for (const s of ['SEGREDO', 'LOCALIZACAO', 'script', 'tEXt', 'eXIf']) expect(raw).not.toContain(s);
  });
  it.each<[string, Buffer]>([
    ['SVG com script', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'.padEnd(80))], ['HTML com assinatura de PNG', Buffer.concat([SIG, Buffer.from('<html><script>alert(1)</script></html>'.padEnd(80))])], ['JPEG com nome de PNG', Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200)])],
    ['conferência de bloco errada', Buffer.concat([SIG, ihdr(60, 20), chunk('IDAT', deflateSync(pixels(60, 20)), true), end])], ['sem fim', Buffer.concat([SIG, ihdr(60, 20), data(pixels(60, 20))])], ['sem imagem', Buffer.concat([SIG, ihdr(60, 20), end, Buffer.alloc(40)])],
    ['imagem que se expande além do anunciado', Buffer.concat([SIG, ihdr(16, 16), data(Buffer.alloc(40_000_000)), end])], ['imagem menor do que o anunciado', Buffer.concat([SIG, ihdr(60, 20), data(pixels(60, 10)), end])], ['16 bits', Buffer.concat([SIG, ihdr(60, 20, 16), data(pixels(60, 40)), end])],
    ['entrelaçada', Buffer.concat([SIG, ihdr(60, 20, 8, 2, 1), data(pixels(60, 20)), end])], ['dois cabeçalhos', Buffer.concat([SIG, ihdr(60, 20), ihdr(60, 20), data(pixels(60, 20)), end])], ['tamanho de bloco falso', (() => { const b = png(60, 20); b.writeUInt32BE(0xfffffff0, 33); return b; })()], ['filtro inexistente', Buffer.concat([SIG, ihdr(60, 20), data((() => { const p = pixels(60, 20); p[0] = 9; return p; })()), end])],
  ])('recusa %s', async (_n, b) => { const before = await h.c.brandLogo.findFirst(), r = await send(admin, b); expect([r.status, r.body.code]).toEqual([422, 'LOGO_INVALID']); expect((await h.c.brandLogo.findFirst())?.sha256).toBe(before?.sha256); expect(await h.c.auditEvent.findFirstOrThrow({ orderBy: { id: 'desc' } })).toMatchObject({ action: 'file_refused', reason: 'LOGO_INVALID', module: 'admin' }); });
  it('recusa dimensões fora do limite, outro tipo de conteúdo e arquivo grande', async () => {
    for (const [w, hh] of [[8, 8], [2001, 20], [20, 1001]] as const) expect((await send(admin, png(w, hh))).body.code).toBe('LOGO_SIZE');
    expect((await send(admin, png(), 'image/svg+xml')).body.code).toBe('LOGO_INVALID'); expect((await send(admin, JSON.stringify({ a: 1 }), 'application/json')).body.code).toBe('LOGO_INVALID'); expect((await send(admin, Buffer.alloc(513 * 1024))).status).toBe(413); expect((await send(admin, png(), 'image/png', 'dark=talvez')).status).toBe(422);
  });
  it('só administração troca, com identidade confirmada e token CSRF', async () => {
    expect((await send(dpo, png())).status).toBe(404); const old = await h.login('admin-2'); expect((await send(old, png())).body.code).toBe('REAUTH_REQUIRED'); expect((await send(h.client(admin.cookie, 'x'), png())).body.code).toBe('CSRF'); expect((await request(h.http).put('/api/admin/brand/logo?dark=false').set('Content-Type', 'image/png').send(png())).status).toBe(401);
  });
  it('o PDF leva o logotipo quando existe', async () => {
    const size = async () => { const id = (await dpo.post('/inventory/export/pdf')).body.id as string, r = await dpo.get(`/exports/${id}/file`).buffer(true).parse((res, cb) => { const p: Buffer[] = []; res.on('data', (d: Buffer) => p.push(d)); res.on('end', () => cb(null, Buffer.concat(p))); }); expect(r.headers['content-type']).toBe('application/pdf'); return (r.body as Buffer).toString('latin1'); };
    await send(admin, png(), 'image/png', 'dark=true'); expect(await size()).toMatch(/\/Subtype\s*\/Image/); await admin.del('/admin/brand/logo'); expect(await size()).not.toMatch(/\/Subtype\s*\/Image/);
  });
});
