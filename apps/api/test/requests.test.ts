import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, today } from '@csd/shared';
import { type Client, createHarness, dep, type Harness, kit } from './harness.js';

let h: Harness, k: Awaited<ReturnType<typeof kit>>, dpo: Client, cgdp: Client, a: Client, admin: Client;
beforeAll(async () => { h = await createHarness(); k = await kit(h); [dpo, cgdp, a, admin] = await Promise.all([h.login('encarregado'), h.login('cgdp'), h.login('colaborador-a'), h.login('admin', { reauth: true })]) as [Client, Client, Client, Client]; });
afterAll(() => h.close());
const create = async (o: Record<string, unknown> = {}) => (await dpo.post('/requests', k.request(o))).body.id as number, get = async (id: number) => (await dpo.get(`/requests/${id}`)).body;
const say = async (id: number, kind: string, text: string) => dpo.post(`/requests/${id}/interactions`, { kind, text, version: (await get(id)).version });

describe('titulares', () => {
  it('gera protocolo e prazo de 15 dias', async () => { const id = await create(); expect(await get(id)).toMatchObject({ protocol: `TIT-${String(id).padStart(4, '0')}`, dueDate: '2027-01-04', status: 'RECEIVED' }); });
  it.each([
    ['CPF com pontos', 'description', 'Pede dados do CPF 123.456.789-09'], ['CPF sem pontos', 'holderReference', '12345678909'], ['CPF em algarismos largos', 'description', '１２３.４５６.７８９-０９'], ['CPF com caractere invisível', 'evidenceRef', '123.456\u200b.789-09'],
    ['e-mail', 'description', 'escreveu de pessoa@example.com'], ['e-mail com espaços', 'holderReference', 'pessoa @ example.com'],
  ])('recusa %s', async (_n, field, value) => {
    const r = await dpo.post('/requests', k.request({ [field]: value })); expect(r.status).toBe(422); expect(r.body.details).toEqual([{ field, code: 'HOLDER_DATA' }]);
    const { rows } = await h.owner.query("SELECT string_agg(a::text, ' ') t FROM audit_event a"); expect(rows[0].t).not.toContain(value); expect(rows[0].t).toContain('holder_data_refused');
  });
  it('recusa nome ou e-mail como campo', async () => { for (const f of ['name', 'email', 'document']) expect((await dpo.post('/requests', k.request({ [f]: 'x' }))).status).toBe(422); });
  it('recusa recebimento futuro', async () => expect((await dpo.post('/requests', k.request({ receivedAt: addDays(today(), 1) }))).status).toBe(422));
  it('exige identidade antes da resposta e segue o fluxo até encerrar', async () => {
    const id = await create(); expect((await say(id, 'COMPANY_REPLY', 'Resposta')).body.code).toBe('IDENTITY_REQUIRED');
    expect((await dpo.post(`/requests/${id}/close`, { version: 0 })).body.code).toBe('NOT_ANSWERED');
    expect((await dpo.post(`/requests/${id}/identity`, { version: 0 })).status).toBe(200); expect((await get(id)).status).toBe('IN_ANALYSIS');
    for (const t of ['Informamos que [descrever]', 'Olá {protocolo}']) expect((await say(id, 'COMPANY_REPLY', t)).body.details[0].code).toBe('PLACEHOLDER');
    expect((await say(id, 'COMPANY_REPLY', 'Seguem as informações.')).status).toBe(200); expect((await get(id)).status).toBe('ANSWERED');
    expect((await dpo.post(`/requests/${id}/close`, { version: (await get(id)).version })).status).toBe(200); expect((await get(id)).status).toBe('CLOSED');
  });
  it('manifestação reabre o mesmo protocolo, com novo prazo', async () => {
    const id = await create({ receivedAt: '2026-11-01' }), before = await get(id); await dpo.post(`/requests/${id}/identity`, { version: 0 }); await say(id, 'COMPANY_REPLY', 'Resposta.');
    const r = await say(id, 'HOLDER_STATEMENT', 'Pede complemento.'), after = await get(id);
    expect(r.body.reopened).toBe(true); expect(after).toMatchObject({ protocol: before.protocol, status: 'IN_ANALYSIS', dueDate: addDays(today(), 15) }); expect(after.interactions.map((i: { kind: string }) => i.kind)).toContain('REOPENED');
  });
  it('manifestação com CPF é recusada', async () => { const id = await create(); expect((await say(id, 'HOLDER_STATEMENT', 'CPF 123.456.789-09')).body.details[0].code).toBe('HOLDER_DATA'); });
  it('mostra onde localizar os dados pelo vínculo', async () => {
    await dpo.post('/inventory/activities', k.activity(await dep(h, 'A'))); const l = (await get(await create())).locate;
    expect(l.systems.map((s: { name: string }) => s.name)).toEqual(['Sistema A']); expect(l.departments).toEqual(['Departamento A']); expect(l.activities.length).toBe(1);
  });
  it('lista pelo prazo mais próximo e filtra', async () => {
    const o = (await dpo.get('/requests?size=100')).body.items; expect(o.map((x: { dueDate: string }) => x.dueDate)).toEqual(o.map((x: { dueDate: string }) => x.dueDate).sort());
    expect((await dpo.get('/requests?filter=done')).body.items.every((x: { status: string }) => ['ANSWERED', 'CLOSED'].includes(x.status))).toBe(true);
  });
  it('CGDP consulta e não altera; colaborador não vê', async () => {
    const id = await create(); expect((await cgdp.get(`/requests/${id}`)).body.can).toEqual({ edit: false, confirmIdentity: false, reply: false, close: false });
    expect((await cgdp.post(`/requests/${id}/identity`, { version: 0 })).status).toBe(404); expect((await a.get('/requests')).status).toBe(404); expect((await a.get('/counters')).body.requests).toBe(0);
  });
  it('o prazo segue o parâmetro, sem mudar os anteriores', async () => {
    const old = await create(), cur = (await admin.get('/admin/parameters/requests')).body; await admin.put('/admin/parameters/requests', { version: cur.version, value: { ...cur.value, dueDays: 10 } });
    expect((await get(await create())).dueDate).toBe('2026-12-30'); expect((await get(old)).dueDate).toBe('2027-01-04');
  });
  it('avisa prazo próximo a quem consulta o módulo', async () => {
    const n = (await dpo.get('/notifications')).body.filter((x: { type: string }) => x.type === 'requestDue'); expect(n.length).toBeGreaterThan(0); expect((await a.get('/notifications')).body.filter((x: { type: string }) => x.type === 'requestDue')).toEqual([]);
    await dpo.post('/notifications/read', { keys: [n[0].key] }); expect((await dpo.get('/notifications')).body.find((x: { key: string }) => x.key === n[0].key).read).toBe(true);
  });
});
