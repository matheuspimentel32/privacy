import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, addYears, today } from '@csd/shared';
import { RequestsService } from '../src/requests/requests.service.js';
import { type Client, createHarness, dep, type Harness, kit } from './harness.js';

let h: Harness, k: Awaited<ReturnType<typeof kit>>, dpo: Client, cgdp: Client, a: Client, admin: Client;
beforeAll(async () => { h = await createHarness(); k = await kit(h); [dpo, cgdp, a, admin] = await Promise.all([h.login('encarregado'), h.login('cgdp'), h.login('colaborador-a'), h.login('admin', { reauth: true })]) as [Client, Client, Client, Client]; });
afterAll(() => h.close());
const create = async (o: Record<string, unknown> = {}) => (await dpo.post('/requests', k.request(o))).body.id as number, get = async (id: number) => (await dpo.get(`/requests/${id}`)).body;
const say = async (id: number, kind: string, text: string) => dpo.post(`/requests/${id}/interactions`, { kind, text, version: (await get(id)).version });

describe('titulares', () => {
  it('gera protocolo e prazo de 15 dias', async () => { const id = await create(); expect(await get(id)).toMatchObject({ protocol: `TIT-${String(id).padStart(4, '0')}`, dueDate: '2027-01-04', status: 'RECEIVED' }); });
  it.each([
    ['CPF com pontos', 'description', 'Pede dados do CPF 123.456.789-09'], ['CPF sem pontos', 'holderName', '12345678909'], ['CPF em algarismos largos', 'description', '１２３.４５６.７８９-０９'], ['CPF com caractere invisível', 'evidenceRef', '123.456\u200b.789-09'],
    ['e-mail', 'description', 'escreveu de pessoa@example.com'], ['e-mail com espaços', 'holderName', 'pessoa @ example.com'],
  ])('recusa %s', async (_n, field, value) => {
    const r = await dpo.post('/requests', k.request({ [field]: value })); expect(r.status).toBe(422); expect(r.body.details).toEqual([{ field, code: 'HOLDER_DATA' }]);
    const { rows } = await h.owner.query("SELECT string_agg(a::text, ' ') t FROM audit_event a"); expect(rows[0].t).not.toContain(value); expect(rows[0].t).toContain('holder_data_refused');
  });
  it('nome e e-mail do titular são obrigatórios e válidos; documento não é aceito', async () => {
    for (const o of [{ holderName: '' }, { holderEmail: '' }, { holderEmail: 'sem-arroba' }, { holderEmail: 'a@b.com\nBcc: x@y.com' }, { document: 'x' }, { cpf: 'x' }, { holderReference: 'x' }]) expect((await dpo.post('/requests', k.request(o))).status, JSON.stringify(o)).toBe(422);
  });
  it('nome e e-mail aparecem só para quem responde, e nunca na trilha, nos avisos ou nas demais tabelas', async () => {
    const name = 'Fulana Inventada', email = 'fulana.inventada@example.com', id = await create({ holderName: name, holderEmail: email });
    expect(await get(id)).toMatchObject({ holderName: name, holderEmail: email }); expect((await get(id)).template).toContain(`Prezado(a) ${name},`);
    await dpo.post(`/requests/${id}/identity`, { version: 0 }); expect((await say(id, 'COMPANY_REPLY', `Prezada ${name}, seguem os dados.`)).status).toBe(200);
    for (const c of [cgdp, await h.login('auditoria')]) {
      for (const u of [`/requests/${id}`, '/requests?filter=all&size=100', '/notifications']) { const r = await c.get(u); expect(r.status).toBe(200); expect(r.text, u).not.toContain(name); expect(r.text, u).not.toContain(email); }
      expect((await c.get(`/requests/${id}`)).body).toMatchObject({ holderName: null, holderEmail: null, officerEmails: [], template: '' });
    }
    expect((await dpo.get('/notifications')).text).not.toContain(name);
    for (const t of ['audit_event', 'notification', 'idempotency_key', 'siem_outbox']) { const { rows } = await h.owner.query(`SELECT coalesce(string_agg(x::text, ' '), '') t FROM ${t} x`); expect(rows[0].t, t).not.toContain(name); expect(rows[0].t, t).not.toContain(email); }
  });
  it('corrige o contato enquanto está em aberto; trocar o e-mail pede nova confirmação de identidade', async () => {
    const id = await create(), fix = async (o: Record<string, unknown>, c = dpo) => c.put(`/requests/${id}/holder`, { holderName: 'Titular Fictício', holderEmail: 'titular@example.com', version: (await get(id)).version, ...o });
    await dpo.post(`/requests/${id}/identity`, { version: 0 }); expect((await fix({ holderName: 'Titular Corrigido' })).status).toBe(200); expect((await get(id)).identity).not.toBeNull();
    expect((await fix({ holderName: 'Titular Corrigido', holderEmail: 'outro@example.com' })).status).toBe(200); expect(await get(id)).toMatchObject({ holderEmail: 'outro@example.com', identity: null, can: { reply: false, confirmIdentity: true } });
    const e = await h.c.auditEvent.findFirstOrThrow({ where: { action: 'request_holder_updated' }, orderBy: { id: 'desc' } }); expect(e.after).toEqual({ fields: ['holderEmail'], identityReset: true });
    expect((await fix({ version: 0 })).body.code).toBe('CONFLICT'); expect((await fix({ holderName: 'CPF 123.456.789-09' })).body.details[0].code).toBe('HOLDER_DATA'); expect((await fix({}, cgdp)).status).toBe(404);
    await dpo.post(`/requests/${id}/identity`, { version: (await get(id)).version }); await say(id, 'COMPANY_REPLY', 'Resposta.'); expect((await fix({})).status).toBe(409); expect((await get(id)).can.editHolder).toBe(false);
  });
  it('a resposta aceita o e-mail do Encarregado na assinatura, e só ele', async () => {
    const cur = (await admin.get('/admin/parameters/officer')).body; expect((await admin.put('/admin/parameters/officer', { version: cur.version, value: { ...cur.value, name: 'Pessoa Encarregada', email: 'encarregado@empresa.example' } })).status).toBe(204);
    const id = await create(); await dpo.post(`/requests/${id}/identity`, { version: 0 }); const half = ((await get(id)).template as string).replace(/\[descrever[^\]]*\]/, 'os dados seguem abaixo.'), text = half.replace('[nome da empresa]', 'Empresa Fictícia');
    // O modelo inicial não traz nome de empresa: sem preencher, a resposta não sai.
    expect((await say(id, 'COMPANY_REPLY', half)).body.details).toEqual([{ field: 'text', code: 'PLACEHOLDER' }]); expect(text).toContain('encarregado@empresa.example');
    for (const bad of ['falso-encarregado@empresa.example', 'encarregado@empresa.example.com', 'titular@example.com']) expect((await say(id, 'COMPANY_REPLY', `${text}\n${bad}`)).body.details, bad).toEqual([{ field: 'text', code: 'HOLDER_DATA' }]);
    expect((await say(id, 'COMPANY_REPLY', text)).status).toBe(200);
  });
  it('prazo de guarda: nome e e-mail saem depois de 10 anos da última movimentação, sem apagar o protocolo', async () => {
    const svc = h.service(RequestsService), name = 'Beltrana (Inventada)', email = 'beltrana@example.com', years = (n: number, days = 0) => `now() - interval '${n} years' + interval '${days} days'`;
    const age = async (id: number, when: string) => { await h.owner.query(`UPDATE subject_request SET created_at = ${when} WHERE id = $1`, [id]); await h.owner.query(`UPDATE subject_interaction SET created_at = ${when} WHERE request_id = $1`, [id]); };
    const answered = async () => { const id = await create({ holderName: name, holderEmail: email, description: `Pedido de BELTRANA  (inventada), cópia dos dados.` }); await dpo.post(`/requests/${id}/identity`, { version: 0 }); expect((await say(id, 'COMPANY_REPLY', `Prezada ${name}, seguem os dados.`)).status).toBe(200); return id; };
    const [old, recent, moved, open] = [await answered(), await answered(), await answered(), await create({ holderName: name, holderEmail: email })];
    await age(old, years(10, -2)); await age(recent, years(10, 2)); await age(moved, years(12)); await age(open, years(12)); await h.owner.query('UPDATE subject_interaction SET created_at = now() WHERE id = (SELECT max(id) FROM subject_interaction WHERE request_id = $1)', [moved]);
    expect((await get(moved)).holderUntil).toBe(addYears(today(), 10)); expect((await get(open)).holderUntil).toBeNull(); expect(await svc.purgeHolders()).toBe(1); expect(await svc.purgeHolders()).toBe(0);
    const r = await get(old), all = JSON.stringify(r).toLowerCase(); expect(r).toMatchObject({ holderName: '', holderEmail: '', holderUntil: null, status: 'ANSWERED', protocol: `TIT-${String(old).padStart(4, '0')}` }); expect(all).not.toContain('beltrana'); expect(all).toContain('prezada [titular removido], seguem os dados.'); expect(r.interactions.at(-1)).toMatchObject({ kind: 'HOLDER_REMOVED', by: null }); expect(r.identity).not.toBeNull();
    for (const id of [recent, moved, open]) expect(await get(id)).toMatchObject({ holderName: name, holderEmail: email });
    const e = await h.c.auditEvent.findFirstOrThrow({ where: { action: 'request_holder_removed' } }); expect(e).toMatchObject({ entityId: String(old), actorType: 'system', after: { years: 10 } });
    // Reaberta depois da remoção: aceita o contato de novo e pede nova confirmação de identidade.
    expect((await say(old, 'HOLDER_STATEMENT', 'Novo complemento.')).body.reopened).toBe(true); expect((await get(old)).can.editHolder).toBe(true); expect((await dpo.put(`/requests/${old}/holder`, { holderName: name, holderEmail: email, version: (await get(old)).version })).status).toBe(200); expect((await get(old)).identity).toBeNull();
  });
  it('prazo de guarda ajustável de 1 a 30 anos, só pela administração', async () => {
    const url = '/admin/parameters/requests', put = async (n: number, c = admin) => { const cur = (await admin.get(url)).body; return c.put(url, { version: cur.version, value: { ...cur.value, holderRetentionYears: n } }); }; expect((await admin.get(url)).body.value.holderRetentionYears).toBe(10);
    for (const n of [0, 31, 1.5]) expect((await put(n)).status, String(n)).toBe(422); expect((await put(5, dpo)).status).toBe(404);
    const id = await create(); await dpo.post(`/requests/${id}/identity`, { version: 0 }); await say(id, 'COMPANY_REPLY', 'Resposta.'); await h.owner.query("UPDATE subject_request SET created_at = now() - interval '6 years' WHERE id = $1", [id]); await h.owner.query("UPDATE subject_interaction SET created_at = now() - interval '6 years' WHERE request_id = $1", [id]);
    const svc = h.service(RequestsService); await svc.purgeHolders(); expect((await get(id)).holderEmail).not.toBe(''); expect((await put(5)).status).toBe(204); await svc.purgeHolders(); expect((await get(id)).holderEmail).toBe(''); expect((await put(10)).status).toBe(204);
  });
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
    const id = await create(); expect((await cgdp.get(`/requests/${id}`)).body.can).toEqual({ edit: false, editHolder: false, confirmIdentity: false, reply: false, close: false });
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
