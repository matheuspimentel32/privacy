import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_MATRIX, today } from '@csd/shared';
import { GROUPS } from '@csd/dev-idp';
import { type Client, createHarness, dep, type Harness, kit } from './harness.js';

let h: Harness, k: Awaited<ReturnType<typeof kit>>, cgdp: Client, dpo: Client, sub: Client, a: Client, b: Client, admin: Client;
beforeAll(async () => {
  h = await createHarness(); k = await kit(h);
  [cgdp, dpo, sub, a, b, admin] = await Promise.all([h.login('cgdp'), h.login('encarregado'), h.login('substituto'), h.login('colaborador-a'), h.login('colaborador-b'), h.login('admin', { reauth: true })]) as [Client, Client, Client, Client, Client, Client];
});
afterAll(() => h.close());
const create = (c: Client, o: Record<string, unknown> = {}, opt: Record<string, unknown> = {}): Promise<number> => k.sent(c, o, opt, c === b ? 'B' : 'A');
/** Envia um rascunho novo com o conteúdo informado e devolve a resposta. */
const send = async (o: Record<string, unknown>, opt: Record<string, unknown> = {}) => cgdp.put(`/dpias/${(await k.draft(cgdp)).id}`, k.dpia({ version: 0, ...o }, opt));
const get = async (id: number, c = dpo) => (await c.get(`/dpias/${id}`)).body;
const decide = async (c: Client, id: number, o: Record<string, unknown> = {}) => c.post(`/dpias/${id}/decision`, { action: 'approve', version: (await h.c.dpia.findUniqueOrThrow({ where: { id } })).version, ...o });
const fields = (r: { body: { details?: { field: string }[] } }) => (r.body.details ?? []).map((x) => x.field);

describe('regras no servidor', () => {
  it.each<[string, Record<string, unknown>, Record<string, unknown>, string]>([
    ['residual acima do inerente', { residual: { p: 5, i: 1 } }, {}, 'residualRisk'], ['sem controle, residual diferente do inerente', {}, { controls: [] }, 'residualRisk'],
    ['início no futuro', { startDate: '2099-01-01' }, {}, 'startDate'], ['justificativa curta', { justification: 'curta' }, {}, 'justification'], ['sem dado', {}, { personalData: [] }, 'personalData'], ['sem risco', {}, { risks: [] }, 'risks'],
  ])('recusa %s', async (_n, o, opt, field) => { const r = await send(o, opt); expect(r.status).toBe(422); expect(fields(r)).toContain(field); });
  it('dado sensível só aceita base do art. 11, e o comum só a do art. 7º', async () => {
    expect(fields(await send({}, { sensitiveData: k.ref(k.ids.health), legalBasis: k.ref(k.ids.legit) }))).toEqual(['legalBasis']);
    expect(fields(await send({}, { legalBasis: k.ref(k.ids.consent) }))).toEqual(['legalBasis']);
    await create(cgdp, {}, { sensitiveData: k.ref(k.ids.health), legalBasis: k.ref(k.ids.consent) });
  });
  it('"não há compartilhamento" exclui as demais, e o controle não entra nos dois', async () => {
    expect(fields(await send({}, { sharing: k.ref(k.ids.none, k.ids.board) }))).toEqual(['sharing']);
    expect(fields(await send({}, { plannedControls: k.ref(k.ids.mfa) }))).toEqual(['plannedControls']);
  });
  it('controle planejado não libera risco residual menor', async () => expect(fields(await send({}, { controls: [], plannedControls: k.ref(k.ids.dlp) }))).toEqual(['residualRisk']));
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
    const opinion = 'Risco conhecido e com plano.'; expect((await decide(dpo, id, { opinion })).body.code).toBe('REAUTH_REQUIRED');
    await h.reauth(dpo); expect((await decide(dpo, id, { opinion })).status).toBe(200);
  });
  it('devolve com parecer obrigatório; pendente não é editado; devolvido volta para análise', async () => {
    const id = await create(cgdp); expect((await cgdp.put(`/dpias/${id}`, k.dpia({ version: 1 }))).body.code).toBe('DPIA_PENDING');
    expect((await decide(dpo, id, { action: 'return' })).status).toBe(422);
    expect((await decide(dpo, id, { action: 'return', opinion: 'Detalhar' })).status).toBe(200);
    expect((await cgdp.put(`/dpias/${id}`, k.dpia({ version: 2 }))).body.id).toBe(id);
    expect(await get(id)).toMatchObject({ status: 'PENDING', revision: 1 });
  });
  it('duas decisões simultâneas: só uma vale', async () => {
    const id = await create(cgdp); await h.db.tx(async (tx) => { await tx.parameter.deleteMany({ where: { key: 'officer' } }); });
    const r = await Promise.all([decide(dpo, id), decide(sub, id, { action: 'return', opinion: 'Rever' })]);
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
    expect(await h.c.dpiaDecision.count({ where: { dpiaId: id, decision: { notIn: ['CREATED', 'SUBMITTED'] } } })).toBe(1);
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
    // Os testes seguintes usam a matriz padrão.
    expect((await admin.put('/admin/matrix', { matrix: DEFAULT_MATRIX, version: (await admin.get('/admin/matrix')).body.version })).status).toBe(200);
  });
});

describe('alcance e lista', () => {
  it('colaborador vê só os DPIAs do próprio departamento', async () => {
    const id = await create(b, { activityName: 'Reservado do B' });
    expect((await a.get(`/dpias/${id}`)).status).toBe(404); expect((await a.put(`/dpias/${id}`, k.dpia({ version: 1 }))).status).toBe(404); expect((await a.get('/dpias?size=100')).text).not.toContain('RESERVADO DO B');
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

describe('ligação com o inventário', () => {
  const required = async (c: Client, l: 'A' | 'B' = 'A', o: Record<string, unknown> = {}, opt: Record<string, unknown> = {}) => { const body = k.activity(await dep(h, l), { name: `Ligada ${++n}`, dpiaNeed: 'REQUIRED', ...o }, opt), r = await c.post('/inventory/activities', body); expect(r.status, r.text).toBe(201); return { body, id: r.body.id as number, dpiaId: r.body.dpiaId as number }; };
  let n = 0;
  const open = (activityId: number) => h.c.dpia.count({ where: { activityId, status: { not: 'CANCELED' } } });
  /** Grava de novo a atividade, mantendo o processo. */
  const save = async (c: Client, x: { id: number; body: Record<string, unknown> }, o: Record<string, unknown> = {}) => { const cur = (await cgdp.get(`/inventory/activities/${x.id}`)).body; return c.put(`/inventory/activities/${x.id}`, { ...x.body, process: { id: cur.processId }, version: cur.version, ...o }); };
  const told = async (c: Client, key: string) => (await c.get('/notifications')).body.some((x: { key: string }) => x.key.startsWith(key));
  /** DPIA anterior ao vínculo, como os que já existiam. */
  const old = async (c: Client, l: 'A' | 'B' = 'A', status = 'APPROVED') => { const id = await k.sent(c, {}, {}, l); await h.c.dpia.update({ where: { id }, data: { activityId: null, source: null, departmentId: await dep(h, l), status } }); return id; };

  it('salvar com "Requer DPIA" cria um único rascunho, com os dados copiados e o resto em branco', async () => {
    const [keep] = await h.items('retentionInventory', 'Até 1 ano'), [abroad] = await h.items('locations', 'País B');
    const x = await required(a, 'A', { transfers: [{ country: { id: abroad }, mechanism: 'UNKNOWN' }] }, { sensitiveData: k.ref(k.ids.health), legalBases: k.ref(k.ids.law, k.ids.legit), sharing: k.ref(k.ids.board), controls: k.ref(k.ids.mfa), retention: k.ref(keep), locations: k.ref(abroad) }), d = await get(x.dpiaId), ids = (f: string) => d.options[f].map((i: { id: number }) => i.id);
    expect(d).toMatchObject({ status: 'DRAFT', processName: 'PROCESSO A', activityName: `LIGADA ${n}`, role: 'CONTROLLER', internationalTransfer: true, startDate: '', inherent: null, residual: null, activity: { id: x.id, departmentName: 'Departamento A' }, changed: [] });
    // Com dado sensível, a base que só vale para dado comum não é copiada.
    expect(Object.fromEntries(Object.keys(d.options).map((f) => [f, ids(f)]))).toEqual({ personalData: [k.ids.cpf], sensitiveData: [k.ids.health], subjects: [k.ids.people], purposes: [k.ids.purpose], legalBasis: [k.ids.law], sharing: [k.ids.board], controls: [k.ids.mfa], retention: [k.ids.keep], volume: [], risks: [], impacts: [], plannedControls: [] });
    for (let i = 0; i < 3; i++) expect((await save(a, x)).body.dpiaId).toBeNull();
    expect(await open(x.id)).toBe(1); expect((await a.get(`/inventory/activities/${x.id}`)).body.dpia).toEqual({ id: x.dpiaId, status: 'DRAFT' });
    expect(await Promise.all([a, cgdp].map((c) => told(c, `dpiaDraft:${x.dpiaId}:`)))).toEqual([true, false]);
  });
  it('gravações simultâneas e pedido direto não criam o segundo DPIA', async () => {
    const x = await required(a, 'A', { dpiaNeed: 'TO_ASSESS' }); expect(x.dpiaId).toBeNull();
    const r = await Promise.all([cgdp, dpo, a].map((c) => c.post('/dpias', { activityId: x.id }))); expect(r.map((y) => y.status).sort()).toEqual([201, 422, 422]);
    expect(r.find((y) => y.status === 422)!.body.code).toBe('ACTIVITY_HAS_DPIA'); expect(await open(x.id)).toBe(1);
  });
  it('retenção sem item de mesmo nome fica em branco; só local no Brasil não é transferência', async () => {
    const [keep] = await h.items('retentionInventory', 'Outro prazo'), [brazil] = await h.items('locations', { name: 'País A', marker: 'brazil' }), d = await get((await required(a, 'A', {}, { retention: k.ref(keep), locations: k.ref(brazil) })).dpiaId);
    expect(d.options.retention).toEqual([]); expect(d.internationalTransfer).toBe(false); expect((await get((await required(a)).dpiaId)).internationalTransfer).toBeNull();
  });
  it('CSV com duas atividades que requerem DPIA cria dois rascunhos', async () => {
    const line = (name: string, need: string) => `Departamento A;Processo A;${name};Texto;Dado A;Titular A;Finalidade A;Base A;Controlador;Sim;${need}`, csv = (...l: string[]) => ['Departamento;Processo;Atividade;Descrição;Dados pessoais;Titulares;Finalidade;Base legal;Papel;Essencial;DPIA', ...l].join('\n');
    const send = async (text: string) => { const p = await cgdp.csv('/inventory/import/preview', text); return { p: p.body, r: await cgdp.csv(`/inventory/import/confirm?digest=${p.body.digest}`, text) }; }, drafts = () => h.c.dpia.count({ where: { status: 'DRAFT', activityName: { startsWith: 'VINDA DO CSV' } } });
    const { p, r } = await send(csv(line('Vinda do CSV 1', 'Requer DPIA'), line('Vinda do CSV 2', 'Requer DPIA'), line('Vinda do CSV 3', 'Não requer'))); expect(p.errors).toEqual([]); expect(r.body).toEqual({ imported: 3 }); expect(await drafts()).toBe(2);
    // Cancelar exige justificativa, que o arquivo não tem: a linha é recusada e a outra segue.
    const again = await send(csv(line('Vinda do CSV 1', 'Não requer'), line('Vinda do CSV 3', 'A avaliar'))); expect(again.p.errors).toEqual([{ line: 2, code: 'DPIA_DRAFT_OPEN', field: 'DPIA' }]); expect(again.r.body).toEqual({ imported: 1 }); expect(await drafts()).toBe(2);
  });
  it('o rascunho segue o departamento da atividade, inclusive quando ela muda de dono', async () => {
    const x = await required(cgdp, 'A', { process: { name: 'Processo que muda' } }), seen = async (c: Client) => [(await c.get(`/dpias/${x.dpiaId}`)).status, (await c.get('/dpias?size=100')).body.items.some((i: { id: number }) => i.id === x.dpiaId)];
    expect([await seen(a), await seen(b)]).toEqual([[200, true], [404, false]]);
    expect((await b.put(`/dpias/${x.dpiaId}`, k.dpia({ version: 0, draft: true }))).status).toBe(404); expect((await b.post(`/dpias/${x.dpiaId}/refresh`, { version: 0 })).status).toBe(404); expect((await b.post('/dpias', { activityId: x.id })).body.details).toEqual([{ field: 'activityId', code: 'INVALID' }]);
    expect((await b.get('/dpias/activities')).body.map((i: { departmentName: string }) => i.departmentName)).not.toContain('Departamento A');
    expect((await save(cgdp, x, { departmentId: await dep(h, 'B') })).status).toBe(200); expect([await seen(a), await seen(b)]).toEqual([[404, false], [200, true]]);
  });
  it('rascunho incompleto é salvo, mas não enviado; valor inválido é recusado nos dois', async () => {
    const { dpiaId: id } = await required(a), empty = { startDate: '', inherent: null, residual: null, justification: '' }, none = { risks: [], impacts: [], volume: [] };
    expect((await a.put(`/dpias/${id}`, k.dpia({ ...empty, draft: true, version: 0 }, none))).status).toBe(200); expect(await get(id)).toMatchObject({ status: 'DRAFT', startDate: '', version: 1 });
    const r = await a.put(`/dpias/${id}`, k.dpia({ ...empty, version: 1 }, none)); expect(r.status).toBe(422); expect(fields(r)).toEqual(expect.arrayContaining(['startDate', 'risks', 'impacts', 'volume', 'inherentRisk', 'residualRisk', 'justification']));
    expect(fields(await a.put(`/dpias/${id}`, k.dpia({ startDate: '2099-01-01', draft: true, version: 1 })))).toEqual(['startDate']); expect((await get(id)).status).toBe('DRAFT');
    expect((await decide(dpo, id)).status).toBe(409);
    expect((await a.put(`/dpias/${id}`, k.dpia({ version: 1, activityName: 'Nome trocado' }))).status).toBe(200); expect(await get(id)).toMatchObject({ status: 'PENDING', activityName: `LIGADA ${n}` });
    expect(await h.c.auditEvent.count({ where: { entityType: 'dpia', entityId: String(id), action: { in: ['dpia_created', 'dpia_updated', 'dpia_submitted'] } } })).toBe(3);
  });
  it('só o rascunho é salvo sem envio', async () => {
    const id = await create(cgdp); await decide(dpo, id, { action: 'return', opinion: 'Rever' });
    expect((await cgdp.put(`/dpias/${id}`, k.dpia({ version: 2, draft: true }))).body.code).toBe('DPIA_NOT_DRAFT'); expect((await cgdp.post(`/dpias/${id}/refresh`, { version: 2 })).body.code).toBe('DPIA_NOT_DRAFT');
  });
  it('"Não requer" com rascunho pede justificativa e cancela; voltar a requerer cria outro', async () => {
    const x = await required(a), no = await save(a, x, { dpiaNeed: 'NOT_REQUIRED' }); expect(no.body.code).toBe('DPIA_DRAFT_OPEN'); expect((await get(x.dpiaId)).status).toBe('DRAFT'); expect((await cgdp.get(`/inventory/activities/${x.id}`)).body.dpiaNeed).toBe('REQUIRED');
    expect(await h.c.auditEvent.count({ where: { action: 'action_refused', reason: 'DPIA_DRAFT_OPEN' } })).toBeGreaterThan(0);
    expect((await save(a, x, { dpiaNeed: 'NOT_REQUIRED', dpiaCancelReason: 'Sem alto risco.' })).status).toBe(200);
    const d = await get(x.dpiaId); expect(d.status).toBe('CANCELED'); expect(d.can.edit).toBe(false); expect(d.history.at(-1)).toMatchObject({ kind: 'CANCELED', opinion: 'Sem alto risco.' });
    expect((await a.put(`/dpias/${x.dpiaId}`, k.dpia({ version: d.version }))).body.code).toBe('DPIA_CANCELED'); expect((await a.post('/dpias', { activityId: x.id })).body.code).toBe('ACTIVITY_NOT_REQUIRED');
    const has = async (s: string) => (await dpo.get(`/dpias?size=100${s}`)).body.items.some((i: { id: number }) => i.id === x.dpiaId); expect([await has(''), await has('&status=CANCELED')]).toEqual([false, true]);
    // A justificativa é texto livre: fica no histórico, não na trilha.
    expect((await h.owner.query("SELECT string_agg(a::text, ' ') t FROM audit_event a WHERE action = 'dpia_canceled'")).rows[0].t).not.toContain('Sem alto risco');
    const again = (await save(a, x)).body.dpiaId; expect(again).toBeGreaterThan(x.dpiaId); expect(await open(x.id)).toBe(1);
  });
  it('"Não requer" depois do envio não muda o DPIA e avisa quem aprova', async () => {
    const { id, activityId } = await k.draft(cgdp), cur = (await cgdp.get(`/inventory/activities/${activityId}`)).body; await cgdp.put(`/dpias/${id}`, k.dpia({ version: 0 }));
    expect(await told(dpo, `dpiaDivergence:${id}:`)).toBe(false);
    expect((await cgdp.put(`/inventory/activities/${activityId}`, k.activity(await dep(h, 'A'), { name: cur.name, process: { id: cur.processId }, version: cur.version, dpiaNeed: 'NOT_REQUIRED' }))).status).toBe(200);
    expect(await get(id)).toMatchObject({ status: 'PENDING', activity: { need: 'NOT_REQUIRED' } }); expect(await Promise.all([dpo, cgdp, a].map((c) => told(c, `dpiaDivergence:${id}:`)))).toEqual([true, false, false]);
  });
  it('mostra o que mudou na atividade e atualiza só isso no rascunho', async () => {
    const x = await required(a, 'A', {}, { controls: k.ref(k.ids.mfa) }); await a.put(`/dpias/${x.dpiaId}`, k.dpia({ version: 0, draft: true }, { controls: k.ref(k.ids.mfa), plannedControls: k.ref(k.ids.dlp), subjects: k.ref(k.ids.people, k.ids.minors) }));
    // O que só a pessoa mudou no DPIA não conta como mudança da atividade.
    expect((await get(x.dpiaId)).changed).toEqual([]);
    const o = x.body.options as Record<string, unknown>; await save(a, x, { name: `Ligada ${n} nova`, options: { ...o, personalData: k.ref(k.ids.cpf, k.ids.name), controls: k.ref(k.ids.dlp) } });
    expect((await get(x.dpiaId)).changed.sort()).toEqual(['activityName', 'controls', 'personalData']);
    expect((await a.post(`/dpias/${x.dpiaId}/refresh`, { version: 0 })).status).toBe(409); expect((await a.post(`/dpias/${x.dpiaId}/refresh`, { version: 1 })).status).toBe(200);
    const d = await get(x.dpiaId), ids = (f: string) => d.options[f].map((i: { id: number }) => i.id);
    expect(d).toMatchObject({ changed: [], activityName: `LIGADA ${n} NOVA`, justification: k.dpia().justification, inherent: { p: 4, i: 4 }, residual: { p: 2, i: 3 } }); expect([ids('personalData'), ids('controls'), ids('plannedControls'), ids('subjects')]).toEqual([[k.ids.cpf, k.ids.name], [k.ids.dlp], [], [k.ids.people, k.ids.minors]]);
    await save(a, x, { options: { ...o, controls: [] } }); expect((await a.post(`/dpias/${x.dpiaId}/refresh`, { version: 2 })).status).toBe(200); expect((await get(x.dpiaId)).residual).toBeNull();
  });
  it('no aprovado, a mudança aparece e o conteúdo não muda; reavaliar mantém o vínculo', async () => {
    const x = await required(cgdp); await cgdp.put(`/dpias/${x.dpiaId}`, k.dpia({ version: 0 })); await decide(dpo, x.dpiaId); await save(cgdp, x, { role: 'OPERATOR' });
    const d = await get(x.dpiaId); expect(d).toMatchObject({ status: 'APPROVED', role: 'CONTROLLER', changed: ['role'], can: { refresh: false } });
    const next = (await cgdp.put(`/dpias/${x.dpiaId}`, k.dpia({ version: d.version, role: 'OPERATOR' }))).body.id as number; expect(next).not.toBe(x.dpiaId); expect(await get(next)).toMatchObject({ changed: [], activity: { id: x.id }, revision: 2 }); expect(await get(x.dpiaId)).toMatchObject({ current: false, changed: [] });
  });
  it('DPIA novo exige atividade; o texto livre não é mais aceito', async () => { expect((await cgdp.post('/dpias', k.dpia())).status).toBe(422); expect((await cgdp.post('/dpias', { activityId: 999_999 })).status).toBe(422); });
  it('DPIA antigo continua válido, pode ser vinculado uma vez e não muda de conteúdo', async () => {
    const id = await old(cgdp), before = await get(id); expect(before).toMatchObject({ activity: null, status: 'APPROVED', can: { link: true, edit: true } }); expect((await dpo.get('/dpias?size=100')).body.items.find((i: { id: number }) => i.id === id).linked).toBe(false);
    const x = await required(cgdp, 'B'), body = { activityId: x.id, version: before.version }; expect((await b.post(`/dpias/${id}/link`, body)).status).toBe(404); expect((await a.post(`/dpias/${id}/link`, body)).body.details).toEqual([{ field: 'activityId', code: 'INVALID' }]);
    expect((await cgdp.post(`/dpias/${id}/link`, body)).body.code).toBe('ACTIVITY_HAS_DPIA'); expect((await get(x.dpiaId)).status).toBe('DRAFT');
    expect((await cgdp.post(`/dpias/${id}/link`, { ...body, replaceDraft: true })).status).toBe(200); expect((await get(x.dpiaId)).status).toBe('CANCELED');
    const after = await get(id); expect(after).toMatchObject({ activity: { id: x.id }, status: 'APPROVED', activityName: before.activityName, justification: before.justification, can: { link: false } }); expect(after.options).toEqual(before.options); expect(after.changed).toContain('activityName');
    expect([(await a.get(`/dpias/${id}`)).status, (await b.get(`/dpias/${id}`)).status]).toEqual([404, 200]); expect((await cgdp.post(`/dpias/${id}/link`, { ...body, version: after.version })).body.code).toBe('DPIA_LINKED');
    // Atividade com DPIA já enviado não recebe outro, nem com a troca pedida.
    const other = await old(cgdp); expect((await cgdp.post(`/dpias/${other}/link`, { activityId: x.id, replaceDraft: true, version: (await get(other)).version })).body.code).toBe('ACTIVITY_HAS_DPIA');
  });
  it('DPIA antigo sem vínculo ainda pode ser corrigido e reavaliado', async () => {
    const back = await old(cgdp, 'A', 'RETURNED'), done = await old(cgdp); expect((await cgdp.put(`/dpias/${back}`, k.dpia({ version: 1, activityName: 'Nome livre' }))).body.id).toBe(back); expect((await get(back)).activityName).toBe('NOME LIVRE');
    const next = (await cgdp.put(`/dpias/${done}`, k.dpia({ version: 1 }))).body.id as number; expect(next).not.toBe(done); expect((await a.get(`/dpias/${next}`)).status).toBe(200); expect((await b.get(`/dpias/${next}`)).status).toBe(404);
  });
  it('o DPIA aceita várias bases legais, e uma incompatível recusa o envio', async () => {
    const id = await create(cgdp, {}, { legalBasis: k.ref(k.ids.law, k.ids.legit) }); expect((await get(id)).options.legalBasis).toHaveLength(2);
    expect(fields(await send({}, { legalBasis: k.ref(k.ids.law, k.ids.consent) }))).toEqual(['legalBasis']); expect(fields(await send({}, { legalBasis: [{ text: 'Base inventada' }] }))).toEqual(['legalBasis']);
  });
  it('rascunho parado é destacado, e o Painel conta quem requer e não tem aprovado', async () => {
    const count = async (c = dpo) => (await c.get('/dashboard')).body.dpia.withoutDpia as number, rows = async (c: Client) => (await c.get('/inventory?status=noDpia')).body.departments.flatMap((d: { processes: { activities: { id: number }[] }[] }) => d.processes.flatMap((p) => p.activities.map((i) => i.id))) as number[], before = await count(), x = await required(cgdp);
    expect(await count()).toBe(before + 1); expect(await rows(dpo)).toHaveLength(before + 1); expect(await rows(dpo)).toContain(x.id); expect(await rows(b)).not.toContain(x.id);
    const item = async () => (await dpo.get('/dpias?size=100&status=DRAFT')).body.items.find((i: { id: number }) => i.id === x.dpiaId); expect((await item()).stalledDays).toBeNull();
    await h.owner.query("UPDATE dpia SET updated_at = now() - interval '16 days' WHERE id = $1", [x.dpiaId]); expect((await item()).stalledDays).toBe(16);
    await cgdp.put(`/dpias/${x.dpiaId}`, k.dpia({ version: 0 })); expect(await count()).toBe(before + 1); await decide(dpo, x.dpiaId); expect(await count()).toBe(before); expect(await rows(dpo)).not.toContain(x.id);
  });
});
