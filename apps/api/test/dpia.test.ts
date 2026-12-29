import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_MATRIX, today } from '@csd/shared';
import { GROUPS } from '@csd/dev-idp';
import { type Client, createHarness, type Harness, kit } from './harness.js';

let h: Harness, k: Awaited<ReturnType<typeof kit>>, cgdp: Client, dpo: Client, sub: Client, a: Client, b: Client, admin: Client;
beforeAll(async () => {
  h = await createHarness(); k = await kit(h);
  [cgdp, dpo, sub, a, b, admin] = await Promise.all([h.login('cgdp'), h.login('encarregado'), h.login('substituto'), h.login('colaborador-a'), h.login('colaborador-b'), h.login('admin', { reauth: true })]) as [Client, Client, Client, Client, Client, Client];
});
afterAll(() => h.close());
const create = async (c: Client, o: Record<string, unknown> = {}, opt: Record<string, unknown> = {}): Promise<number> => { const r = await c.post('/dpias', k.dpia(o, opt)); expect(r.body, JSON.stringify(r.body)).toHaveProperty('id'); return r.body.id as number; };
const get = async (id: number, c = dpo) => (await c.get(`/dpias/${id}`)).body;
const decide = (c: Client, id: number, o: Record<string, unknown> = {}) => c.post(`/dpias/${id}/decision`, { action: 'approve', version: 0, ...o });
const fields = (r: { body: { details?: { field: string }[] } }) => (r.body.details ?? []).map((x) => x.field);

describe('regras no servidor', () => {
  it.each<[string, Record<string, unknown>, Record<string, unknown>, string]>([
    ['residual acima do inerente', { residual: { p: 5, i: 1 } }, {}, 'residualRisk'], ['sem controle, residual diferente do inerente', {}, { controls: [] }, 'residualRisk'],
    ['início no futuro', { startDate: '2099-01-01' }, {}, 'startDate'], ['justificativa curta', { justification: 'curta' }, {}, 'justification'], ['sem dado', {}, { personalData: [] }, 'personalData'], ['sem risco', {}, { risks: [] }, 'risks'],
  ])('recusa %s', async (_n, o, opt, field) => { const r = await cgdp.post('/dpias', k.dpia(o, opt)); expect(r.status).toBe(422); expect(fields(r)).toContain(field); });
  it('dado sensível só aceita base do art. 11, e o comum só a do art. 7º', async () => {
    expect(fields(await cgdp.post('/dpias', k.dpia({}, { sensitiveData: k.ref(k.ids.health), legalBasis: k.ref(k.ids.legit) })))).toEqual(['legalBasis']);
    expect(fields(await cgdp.post('/dpias', k.dpia({}, { legalBasis: k.ref(k.ids.consent) })))).toEqual(['legalBasis']);
    await create(cgdp, {}, { sensitiveData: k.ref(k.ids.health), legalBasis: k.ref(k.ids.consent) });
  });
  it('"não há compartilhamento" exclui as demais, e o controle não entra nos dois', async () => {
    expect(fields(await cgdp.post('/dpias', k.dpia({}, { sharing: k.ref(k.ids.none, k.ids.board) })))).toEqual(['sharing']);
    expect(fields(await cgdp.post('/dpias', k.dpia({}, { plannedControls: k.ref(k.ids.mfa) })))).toEqual(['plannedControls']);
  });
  it('controle planejado não libera risco residual menor', async () => expect(fields(await cgdp.post('/dpias', k.dpia({}, { controls: [], plannedControls: k.ref(k.ids.dlp) })))).toEqual(['residualRisk']));
});

describe('decisão', () => {
  it('quem envia não aprova, e a tentativa fica na trilha', async () => {
    const id = await create(dpo); expect((await decide(dpo, id)).body.code).toBe('SELF_APPROVAL');
    expect(await h.c.auditEvent.count({ where: { entityId: String(id), result: 'denied', reason: 'self_approval' } })).toBe(1);
    expect((await get(id)).can).toMatchObject({ decide: false, selfSubmitted: true });
  });
  it('administrador, CGDP e colaborador não aprovam', async () => { const id = await create(dpo); for (const c of [admin, cgdp, a]) expect((await decide(c, id)).status).toBe(404); });
  it('administrador com perfil de Encarregado somado continua sem aprovar', async () => {
    const both = await h.login('admin-2', { groups: [GROUPS.admin, GROUPS.officer] }), id = await create(cgdp);
    expect((await decide(both, id)).status).toBe(404);
  });
  it('aprova e grava nível, posição e versão da matriz', async () => {
    const id = await create(cgdp); expect((await decide(dpo, id)).status).toBe(200);
    expect(await h.c.dpiaDecision.findFirst({ where: { dpiaId: id, decision: 'APPROVED' } })).toMatchObject({ residualP: 2, residualI: 3, residualLevel: 3, inherentLevel: 5, matrixId: expect.any(Number) });
  });
  it('ajuste exige parecer e respeita o inerente', async () => {
    const id = await create(cgdp); expect((await decide(dpo, id, { position: { p: 1, i: 3 } })).status).toBe(422);
    expect((await decide(dpo, id, { position: { p: 5, i: 3 }, opinion: 'x' })).status).toBe(422);
    expect((await decide(dpo, id, { position: { p: 1, i: 3 }, opinion: 'Controle mais forte' })).status).toBe(200);
    expect((await get(id)).residual).toMatchObject({ p: 1, i: 3, level: 2 });
  });
  it('risco Alto ou Crítico exige reautenticação', async () => {
    const id = await create(cgdp, { residual: { p: 4, i: 4 } });
    expect((await decide(dpo, id)).body.code).toBe('REAUTH_REQUIRED');
    await h.reauth(dpo); expect((await decide(dpo, id)).status).toBe(200);
  });
  it('devolve com parecer obrigatório; pendente não é editado; devolvido volta para análise', async () => {
    const id = await create(cgdp); expect((await cgdp.put(`/dpias/${id}`, k.dpia({ version: 0 }))).body.code).toBe('DPIA_PENDING');
    expect((await decide(dpo, id, { action: 'return' })).status).toBe(422);
    expect((await decide(dpo, id, { action: 'return', opinion: 'Detalhar' })).status).toBe(200);
    expect((await cgdp.put(`/dpias/${id}`, k.dpia({ version: 1 }))).body.id).toBe(id);
    expect(await get(id)).toMatchObject({ status: 'PENDING', revision: 1 });
  });
  it('duas decisões simultâneas: só uma vale', async () => {
    const id = await create(cgdp); await h.db.tx(async (tx) => { await tx.parameter.deleteMany({ where: { key: 'officer' } }); });
    const r = await Promise.all([decide(dpo, id), decide(sub, id, { action: 'return', opinion: 'Rever' })]);
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
    expect(await h.c.dpiaDecision.count({ where: { dpiaId: id, decision: { not: 'SUBMITTED' } } })).toBe(1);
  });
  it('substituto só decide na ausência, e o histórico mostra', async () => {
    const set = async (absenceStart: string) => { const v = (await admin.get('/admin/parameters/officer')).body.version; expect((await admin.put('/admin/parameters/officer', { version: v, value: { name: 'E', email: '', substituteName: 'S', substituteEmail: '', substituteUserId: sub.userId, absenceStart, absenceEnd: '' } })).status).toBe(204); };
    const id = await create(cgdp), can = async () => (await sub.get(`/dpias/${id}`)).body.can, listed = async () => (await sub.get('/dpias?size=100')).body.items.find((x: { id: number }) => x.id === id).can.decide, told = async () => (await sub.get('/notifications')).body.some((n: { key: string }) => n.key.startsWith(`dpiaPending:${id}:`));
    await set(''); expect((await decide(sub, id)).body.code).toBe('SUBSTITUTE_NOT_ACTIVE');
    // Fora da ausência, a tela não oferece a decisão e diz o motivo.
    expect(await can()).toMatchObject({ decide: false, substituteOff: true }); expect([await listed(), await told()]).toEqual([false, false]);
    await set(today()); expect(await can()).toMatchObject({ decide: true, substituteOff: false }); expect([await listed(), await told()]).toEqual([true, true]);
    expect((await decide(sub, id)).status).toBe(200);
    expect((await get(id)).history.at(-1)).toMatchObject({ kind: 'APPROVED', bySubstitute: true });
    expect(await h.c.auditEvent.count({ where: { action: 'dpia_approved', actorType: 'substitute' } })).toBe(1);
  });
});

describe('versões e matriz', () => {
  it('a devolução avisa só quem enviou, ou quem pode corrigir se a pessoa saiu', async () => {
    const id = await create(a), told = async (c: Client) => (await c.get('/notifications')).body.some((n: { key: string }) => n.key.startsWith(`returned:d${id}:`));
    expect((await decide(dpo, id, { action: 'return', opinion: 'Rever' })).status).toBe(200);
    expect(await Promise.all([a, cgdp, dpo, admin].map(told))).toEqual([true, false, false, false]);
    await h.c.appUser.update({ where: { id: a.userId! }, data: { active: false } });
    try { expect(await told(cgdp)).toBe(true); } finally { await h.c.appUser.update({ where: { id: a.userId! }, data: { active: true } }); }
  });
  it('reavaliar cria versão e preserva a anterior', async () => {
    const id = await create(cgdp); await decide(dpo, id); const v = (await get(id)).version;
    const next = (await cgdp.put(`/dpias/${id}`, k.dpia({ version: v, residual: { p: 1, i: 1 } }))).body.id as number;
    expect(next).not.toBe(id); expect(await get(id)).toMatchObject({ status: 'APPROVED', current: false, residual: { p: 2, i: 3 } });
    expect(await get(next)).toMatchObject({ status: 'PENDING', revision: 2, current: true });
    expect((await cgdp.put(`/dpias/${id}`, k.dpia({ version: v }))).status).toBe(404);
  });
  it('duas reavaliações simultâneas criam uma só versão', async () => {
    const id = await create(cgdp); await decide(dpo, id); const v = (await get(id)).version, r = await Promise.all([cgdp, sub].map((c) => c.put(`/dpias/${id}`, k.dpia({ version: v }))));
    expect(r.filter((x) => x.status === 200).length).toBe(1);
  });
  it('mudar a matriz não altera o DPIA aprovado, só os propostos', async () => {
    const done = await create(cgdp), open = await create(cgdp); await decide(dpo, done);
    const cur = (await admin.get('/admin/matrix')).body, m = structuredClone(DEFAULT_MATRIX); m.cells[2]![1] = 5; m.levels[2]!.name = 'Outro nome';
    expect((await admin.put('/admin/matrix', { matrix: m, version: cur.version })).status).toBe(200);
    expect((await get(done)).residual).toMatchObject({ level: 3, name: 'Médio' }); expect((await get(open)).residual.level).toBe(5);
    expect((await admin.put('/admin/matrix', { matrix: m, version: cur.version })).status).toBe(409);
  });
});

describe('alcance e lista', () => {
  it('colaborador vê só os DPIAs do próprio departamento', async () => {
    const id = await create(b, { activityName: 'Reservado do B' });
    expect((await a.get(`/dpias/${id}`)).status).toBe(404); expect((await a.put(`/dpias/${id}`, k.dpia({ version: 0 }))).status).toBe(404); expect((await a.get('/dpias?size=100')).text).not.toContain('RESERVADO DO B');
    expect((await b.get(`/dpias/${id}`)).status).toBe(200); expect((await dpo.get(`/dpias/${id}`)).status).toBe(200);
  });
  it('ordem inicial: início do tratamento, do mais recente ao mais antigo', async () => {
    await create(cgdp, { startDate: '2020-01-01' }); await create(cgdp, { startDate: '2026-06-01' });
    const d = (await dpo.get('/dpias?size=100')).body.items.map((x: { startDate: string }) => x.startDate); expect(d).toEqual([...d].sort().reverse());
  });
  it('filtra e pagina', async () => {
    expect((await dpo.get('/dpias?status=PENDING&size=100')).body.items.every((x: { status: string }) => x.status === 'PENDING')).toBe(true);
    expect((await dpo.get('/dpias?nature=sensitive')).body.total).toBe(1); expect((await dpo.get('/dpias')).body.items.length).toBe(10); expect((await dpo.get('/dpias?size=1000')).status).toBe(422);
  });
  it('sinaliza a avaliação vencida', async () => {
    const id = await create(cgdp, { activityName: 'Antigo' }); await decide(dpo, id); await h.c.dpia.update({ where: { id }, data: { approvedAt: new Date(Date.now() - 400 * 86_400_000) } });
    expect((await dpo.get('/dpias?q=antigo')).body.items[0].expired).toBe(true);
  });
});
