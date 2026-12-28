import { fold } from '@csd/shared';
import request from 'supertest';
import { Reflector } from '@nestjs/core';
import type { ExecutionContext } from '@nestjs/common';
import { GROUPS } from '@csd/dev-idp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AccessGuard, buckets } from '../src/auth/guard.js';
import { SessionService } from '../src/auth/session.service.js';
import { requestContext } from '../src/core/context.js';
import { Params } from '../src/core/params.js';
import { type Client, createHarness, dep, type Harness, kit } from './harness.js';

/** Barreiras que ficam atrás de outra: cada uma é exercitada sem a ajuda da anterior. */
let h: Harness, k: Awaited<ReturnType<typeof kit>>, dpo: Client;
beforeAll(async () => { h = await createHarness(); k = await kit(h); dpo = await h.login('encarregado'); });
beforeEach(() => buckets.clear());
afterAll(() => h.close());
const security = async (o: Record<string, number>) => { const p = h.service(Params), v = await p.get('security'); p.get = (async (key: string) => (key === 'security' ? { ...v, ...o } : Params.prototype.get.call(p, key as 'security'))) as typeof p.get; return () => { delete (p as { get?: unknown }).get; }; };

describe('entrada', () => {
  it('rota sem regra declarada não responde', async () => {
    const handler = () => undefined, ec = { switchToHttp: () => ({ getRequest: () => ({ method: 'GET', headers: {} }) }), getHandler: () => handler, getClass: () => class {} } as unknown as ExecutionContext;
    expect(new Reflector().getAllAndOverride('csd:rule', [handler])).toBeUndefined();
    await expect(requestContext.run({ requestId: 'x', ip: '127.0.0.9' } as never, () => new AccessGuard(new Reflector(), h.service(SessionService), h.db, h.service(Params), h.env).canActivate(ec))).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('limite de requisições por pessoa, sem afetar as demais', async () => {
    const other = await h.login('cgdp'), undo = await security({ requestsPerMinute: 5 }); buckets.clear();
    try { const s: number[] = []; for (let i = 0; i < 7; i++) s.push((await dpo.get('/auth/me')).status); expect(s).toEqual([200, 200, 200, 200, 200, 429, 429]); expect((await other.get('/auth/me')).status).toBe(200); } finally { undo(); }
  });
  it('limite de requisições por endereço, mesmo sem sessão', async () => {
    const undo = await security({ requestsPerMinute: 5 }); buckets.clear();
    try { const s: number[] = []; for (let i = 0; i < 12; i++) s.push((await request(h.http).get('/api/auth/me')).status); expect(s).toEqual([...Array<number>(10).fill(401), 429, 429]); } finally { undo(); buckets.clear(); }
  });
  it('conta desativada direto no banco perde o acesso na requisição seguinte', async () => {
    const c = await h.login('auditoria'); expect((await c.get('/inventory')).status).toBe(200);
    await h.c.appUser.update({ where: { id: c.userId! }, data: { active: false } }); expect((await c.get('/inventory')).status).toBe(401); await h.c.appUser.update({ where: { id: c.userId! }, data: { active: true } });
  });
});
describe('alcance de consulta maior que o de edição', () => {
  it('quem consulta tudo e edita um departamento não altera o outro', async () => {
    const id = (await dpo.post('/inventory/activities', k.activity(await dep(h, 'B'), { process: { name: 'Processo B' } }))).body.id as number, both = await h.login('colaborador-a', { groups: [GROUPS.staff, GROUPS.departmentA, GROUPS.auditor] });
    const seen = await both.get(`/inventory/activities/${id}`); expect(seen.status).toBe(200); expect(seen.body.can.edit).toBe(false);
    const processId = (await h.c.process.findFirstOrThrow({ where: { nameKey: fold('Processo B') } })).id;
    expect((await both.put(`/inventory/activities/${id}`, k.activity(await dep(h, 'B'), { process: { id: processId }, version: seen.body.version, description: 'Alterada' }))).status).toBe(404);
    expect((await h.c.activity.findUniqueOrThrow({ where: { id } })).description).toBe('Descrição da atividade');
  });
});
it('exportações simultâneas têm limite por pessoa', async () => {
  const max = (await h.service(Params).get('security')).maxExportsPerUser, row = (userId: number, i: number) => ({ id: `00000000-0000-4000-8000-${String(userId * 100 + i).padStart(12, '0')}`, userId, fileName: 'x.csv', mime: 'text/csv', expiresAt: new Date(Date.now() + 600_000) });
  await h.c.exportFile.createMany({ data: Array.from({ length: max }, (_, i) => row(dpo.userId!, i)) });
  const r = await dpo.post('/inventory/export/csv'); expect([r.status, r.body.code]).toEqual([429, 'EXPORT_LIMIT']);
  expect((await (await h.login('cgdp')).post('/inventory/export/csv')).status).toBeLessThan(300);
});
it('metadados do SSO só do Entra ID, por HTTPS', async () => {
  const admin = await h.login('admin', { reauth: true });
  for (const url of ['http://login.microsoftonline.com/x/federationmetadata.xml', 'https://login.microsoftonline.com.exemplo.invalid/x', 'https://login.microsoftonline.com:8443/x', 'http://169.254.169.254/latest/meta-data/', 'https://exemplo.invalid/federationmetadata.xml', 'http://127.0.0.1:5432/'])
    expect((await admin.post('/admin/sso/metadata', { url })).body.code, url).toBe('METADATA_URL');
});
