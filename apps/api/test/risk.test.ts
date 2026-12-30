import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, addMonths, DEFAULT_PARAMETERS, MODULES, today } from '@csd/shared';
import { GROUPS } from '@csd/dev-idp';
import { type Client, createHarness, dep, type Harness, kit } from './harness.js';

let h: Harness, k: Awaited<ReturnType<typeof kit>>, cgdp: Client, dpo: Client, grc: Client, ownerA: Client, ownerB: Client, admin: Client, a: Client;
beforeAll(async () => {
  h = await createHarness(); k = await kit(h); const r = { reauth: true };
  [cgdp, dpo, grc, ownerA, ownerB, admin, a] = await Promise.all([h.login('cgdp', r), h.login('encarregado', r), h.login('riscos', r), h.login('gestor-a', r), h.login('gestor-b', r), h.login('admin', r), h.login('colaborador-a', r)]) as [Client, Client, Client, Client, Client, Client, Client];
});
afterAll(() => h.close());

const OPINION = 'Parecer com o tamanho mínimo exigido.', HIGH = { residual: { p: 3, i: 4 } }, CRITICAL = { residual: { p: 4, i: 4 } };
const get = async (id: number, c = dpo) => (await c.get(`/dpias/${id}`)).body;
const version = async (id: number) => (await h.c.dpia.findUniqueOrThrow({ where: { id } })).version;
const decide = async (id: number, o: Record<string, unknown> = {}, c = dpo) => c.post(`/dpias/${id}/decision`, { action: 'approve', opinion: OPINION, version: await version(id), ...o });
const analyze = async (id: number, o: Record<string, unknown> = {}, c = grc) => c.post(`/dpias/${id}/risk-analysis`, { action: 'favorable', opinion: OPINION, version: await version(id), ...o });
const accept = async (id: number, o: Record<string, unknown> = {}, c = ownerA) => c.post(`/dpias/${id}/risk-acceptance`, { action: 'accept', opinion: OPINION, reassessOn: addDays(today(), 60), version: await version(id), ...o });
const fields = (r: { body: { details?: { field: string; code: string }[] } }) => (r.body.details ?? []).map((x) => [x.field, x.code]);
const told = async (c: Client, key: string): Promise<boolean> => (await c.get('/notifications')).body.some((n: { key: string }) => n.key.startsWith(key));
const denied = (id: number, action: string, reason: string) => h.c.auditEvent.count({ where: { entityId: String(id), action, result: 'denied', reason } });
/** DPIA levado até a etapa pedida. */
const at = async (stage: 'analysis' | 'acceptance' | 'accepted', o: Record<string, unknown> = HIGH, l: 'A' | 'B' = 'A') => {
  const id = await k.sent(cgdp, o, {}, l); expect((await decide(id)).status).toBe(200);
  if (stage !== 'analysis') expect((await analyze(id)).status).toBe(200);
  if (stage === 'accepted') expect((await accept(id, {}, l === 'A' ? ownerA : ownerB)).status).toBe(200);
  return id;
};
/** Muda a data do aceite por fora: pela aplicação ela não muda. */
const move = async (id: number, day: string) => { await h.owner.query('ALTER TABLE dpia_decision DISABLE TRIGGER dpia_acceptance_no_change'); await h.owner.query("UPDATE dpia_decision SET reassess_on = $2 WHERE dpia_id = $1 AND decision = 'RISK_ACCEPTED'", [id, day]); await h.owner.query('ALTER TABLE dpia_decision ENABLE TRIGGER dpia_acceptance_no_change'); };

describe('quando o aceite é exigido', () => {
  it('residual Alto não chega a aprovado só com a decisão do Encarregado', async () => {
    const id = await k.sent(cgdp, HIGH); expect(fields(await decide(id, { opinion: 'curto' }))).toEqual([['opinion', 'TOO_SHORT']]); expect(fields(await decide(id, { opinion: '' }))).toEqual([['opinion', 'TOO_SHORT']]);
    expect((await decide(id)).status).toBe(200); expect(await get(id)).toMatchObject({ status: 'RISK_ANALYSIS', residual: { level: 4 }, can: { edit: false } });
    expect((await h.c.dpia.findUniqueOrThrow({ where: { id } })).approvedAt).toBeNull(); expect((await cgdp.put(`/dpias/${id}`, k.dpia({ version: 2 }))).body.code).toBe('DPIA_PENDING');
  });
  it('residual Médio segue o fluxo de antes', async () => { const id = await k.sent(cgdp); expect((await decide(id, { opinion: '' })).status).toBe(200); expect(await get(id)).toMatchObject({ status: 'APPROVED', acceptance: { without: false } }); });
  it('vale o residual da decisão, não o proposto', async () => { const id = await k.sent(cgdp); expect((await decide(id, { position: { p: 2, i: 3 }, opinion: '' })).status).toBe(200); const up = await k.sent(cgdp, HIGH); expect((await decide(up, { position: { p: 1, i: 3 } })).status).toBe(200); expect((await get(up)).status).toBe('APPROVED'); });
  it('o nível mínimo e os prazos são configuráveis, com identidade confirmada', async () => {
    const put = async (v: object, c = admin) => c.put('/admin/parameters/risk', { value: { ...DEFAULT_PARAMETERS.risk, ...v }, version: (await admin.get('/admin/parameters/risk')).body.version });
    expect((await put({}, dpo)).status).toBe(404); expect((await put({ maxMonthsCritical: 13 })).status).toBe(422); expect((await put({ acceptanceLevel: 0 })).status).toBe(422);
    await h.c.session.updateMany({ where: { userId: admin.userId }, data: { reauthAt: null } }); expect((await put({})).body.code).toBe('REAUTH_REQUIRED'); await h.reauth(admin);
    expect((await put({ acceptanceLevel: 3, maxMonths: 2, maxMonthsCritical: 1 })).status).toBe(204);
    const id = await at('acceptance', {}); expect((await get(id, ownerA)).acceptance.limit).toBe(addMonths(today(), 2)); expect(fields(await accept(id, { reassessOn: addDays(addMonths(today(), 2), 1) }))).toEqual([['reassessOn', 'REASSESS_RANGE']]);
    expect((await put({})).status).toBe(204);
  });
});

describe('análise de GRC', () => {
  it('favorável segue para o aceite, com condições', async () => {
    const id = await at('analysis'); expect((await get(id, grc)).can).toMatchObject({ analyze: true, accept: false, edit: false }); expect(fields(await analyze(id, { opinion: 'curto' }))).toEqual([['opinion', 'TOO_SHORT']]);
    expect((await analyze(id, { conditions: 'Revisar o controle em 90 dias.' })).status).toBe(200); const d = await get(id); expect(d.status).toBe('RISK_ACCEPTANCE'); expect(d.history.at(-1)).toMatchObject({ kind: 'RISK_FAVORABLE', opinion: OPINION, conditions: 'Revisar o controle em 90 dias.', by: 'Pessoa de Riscos' });
  });
  it('desfavorável devolve, e o novo envio percorre tudo de novo', async () => {
    const id = await at('analysis'); expect((await analyze(id, { action: 'unfavorable' })).status).toBe(200); expect(await get(id, cgdp)).toMatchObject({ status: 'RETURNED', can: { edit: true } }); expect(await told(cgdp, `returned:d${id}:`)).toBe(true);
    expect((await cgdp.put(`/dpias/${id}`, k.dpia({ ...HIGH, version: await version(id) }))).status).toBe(200); expect((await get(id)).status).toBe('PENDING'); expect((await decide(id)).status).toBe(200); expect((await get(id)).status).toBe('RISK_ANALYSIS');
  });
  it('sem a permissão, 404; fora da etapa, conflito', async () => {
    const id = await at('analysis'); for (const c of [cgdp, dpo, a, admin, ownerA]) expect((await analyze(id, {}, c)).status).toBe(404); expect((await accept(id)).status).toBe(409); expect((await analyze(await at('acceptance'))).status).toBe(409);
  });
});

describe('aceite do departamento', () => {
  it('aceito com justificativa e data vira "Aprovado com risco aceito"', async () => {
    const id = await at('acceptance'), day = addDays(today(), 90); expect((await get(id, ownerA)).can).toMatchObject({ accept: true, analyze: false });
    expect(fields(await accept(id, { opinion: '' }))).toEqual([['opinion', 'TOO_SHORT']]); expect(fields(await accept(id, { reassessOn: '' }))).toEqual([['reassessOn', 'REQUIRED']]);
    expect((await accept(id, { reassessOn: day })).status).toBe(200); const d = await get(id); expect(d).toMatchObject({ status: 'ACCEPTED', reassessOn: day }); expect(d.history.at(-1)).toMatchObject({ kind: 'RISK_ACCEPTED', reassessOn: day, by: 'Gestor do Departamento A' });
    expect((await h.c.dpia.findUniqueOrThrow({ where: { id } })).approvedAt).not.toBeNull();
  });
  it('recusado volta para ajuste', async () => { const id = await at('acceptance'); expect(fields(await accept(id, { action: 'refuse', opinion: 'x' }))).toEqual([['opinion', 'TOO_SHORT']]); expect((await accept(id, { action: 'refuse', reassessOn: '' })).status).toBe(200); const d = await get(id); expect(d.status).toBe('RETURNED'); expect(d.history.at(-1)).toMatchObject({ kind: 'RISK_REFUSED', reassessOn: null }); });
  it('prazo máximo: 12 meses para Alto, 6 para Crítico, e nunca hoje ou antes', async () => {
    for (const [o, months] of [[HIGH, 12], [CRITICAL, 6]] as const) {
      const id = await at('acceptance', o), max = addMonths(today(), months); expect((await get(id, ownerA)).acceptance.limit).toBe(max);
      for (const reassessOn of [addDays(max, 1), today(), addDays(today(), -1)]) expect(fields(await accept(id, { reassessOn }))).toEqual([['reassessOn', 'REASSESS_RANGE']]);
      expect((await accept(id, { reassessOn: max })).status).toBe(200);
    }
  });
  it('quem aceita pelo Departamento A não aceita pelo B, nem com alcance sobre todos', async () => {
    const id = await at('acceptance', HIGH, 'B'); expect((await accept(id, {}, ownerA)).status).toBe(404);
    const wide = await h.c.role.create({ data: { name: 'Vê tudo e aceita', acceptRisk: true, permissions: { create: MODULES.map((module) => ({ module, level: module === 'dpia' ? 1 : 0 })) } } }), g = '00000000-0000-4000-8000-0000000000aa'; await h.c.groupRole.create({ data: { objectId: g, name: 'amplo', roleId: wide.id } });
    const c = await h.login('sem-grupo', { reauth: true, groups: [g, GROUPS.departmentA] }); expect((await get(id, c)).can).toMatchObject({ accept: false, otherDepartment: true });
    expect((await accept(id, {}, c)).body.code).toBe('RISK_OTHER_DEPARTMENT'); expect(await denied(id, 'dpia_risk_accepted', 'other_department')).toBe(1); expect((await get(id)).status).toBe('RISK_ACCEPTANCE');
    expect((await accept(id, {}, ownerB)).status).toBe(200);
  });
  it('parecer e aceite exigem identidade confirmada', async () => {
    const id = await at('analysis'), off = (c: Client) => h.c.session.updateMany({ where: { userId: c.userId }, data: { reauthAt: null } });
    await off(grc); expect((await analyze(id)).body.code).toBe('REAUTH_REQUIRED'); await h.reauth(grc); await analyze(id); await off(ownerA); expect((await accept(id)).body.code).toBe('REAUTH_REQUIRED'); expect((await accept(id, { action: 'refuse' })).body.code).toBe('REAUTH_REQUIRED'); await h.reauth(ownerA); expect((await get(id)).status).toBe('RISK_ACCEPTANCE');
  });
  it('dois aceites simultâneos: só um vale', async () => { const id = await at('acceptance'), r = await Promise.all([accept(id), accept(id, { action: 'refuse' })]); expect(r.map((x) => x.status).sort()).toEqual([200, 409]); });
});

describe('quatro pessoas diferentes', () => {
  /** Uma pessoa com todas as permissões do fluxo. */
  const everything = async (l: 'admin-2' | 'substituto' | 'auditoria') => h.login(l, { reauth: true, groups: [GROUPS.officer, GROUPS.risk, GROUPS.riskOwner, GROUPS.departmentA] });
  it('quem enviou não analisa nem aceita', async () => {
    const all = await everything('substituto'), id = await k.sent(all, HIGH); await decide(id); expect((await get(id, all)).can).toMatchObject({ analyze: false, sameStep: true }); expect((await analyze(id, {}, all)).body.code).toBe('SAME_PERSON'); expect(await denied(id, 'dpia_risk_analyzed', 'same_person')).toBe(1);
    await analyze(id); expect((await accept(id, {}, all)).body.code).toBe('SAME_PERSON'); expect((await accept(id, { action: 'refuse' }, all)).body.code).toBe('SAME_PERSON'); expect([await denied(id, 'dpia_risk_accepted', 'same_person'), await denied(id, 'dpia_risk_refused', 'same_person')]).toEqual([1, 1]);
  });
  it('quem decidiu como Encarregado não analisa nem aceita', async () => { const all = await everything('substituto'), id = await k.sent(cgdp, HIGH); expect((await decide(id, {}, all)).status).toBe(200); expect((await analyze(id, {}, all)).body.code).toBe('SAME_PERSON'); await analyze(id); expect((await accept(id, {}, all)).body.code).toBe('SAME_PERSON'); });
  it('quem analisou não aceita', async () => { const all = await everything('auditoria'), id = await at('analysis'); expect((await analyze(id, {}, all)).status).toBe(200); expect((await accept(id, {}, all)).body.code).toBe('SAME_PERSON'); expect((await accept(id)).status).toBe(200); });
  it('administrador não recebe as permissões, nem somando perfis', async () => {
    const both = await h.login('admin-2', { reauth: true, groups: [GROUPS.admin, GROUPS.risk, GROUPS.riskOwner, GROUPS.departmentA] }), id = await at('analysis'); expect((await analyze(id, {}, both)).status).toBe(404); await analyze(id); expect((await accept(id, {}, both)).status).toBe(404);
    const role = (await admin.get('/admin/roles')).body.find((r: { key: string }) => r.key === 'risk'), body = { name: role.name, departmentScoped: false, levels: role.levels, capabilities: role.capabilities, version: role.version };
    for (const c of ['analyzeRisk', 'acceptRisk']) expect((await admin.put(`/admin/roles/${role.id}`, { ...body, levels: { ...role.levels, admin: 2 }, capabilities: { ...role.capabilities, analyzeRisk: false, [c]: true } })).body.code).toBe('ADMIN_CANNOT_DECIDE');
    expect((await admin.put(`/admin/roles/${role.id}`, { ...body, levels: { ...role.levels, dpia: 0 } })).status).toBe(422);
  });
});

describe('aceite registrado', () => {
  it('não é editado nem excluído, nem direto no banco pela aplicação', async () => {
    const id = await at('accepted'), row = await h.c.dpiaDecision.findFirstOrThrow({ where: { dpiaId: id, decision: 'RISK_ACCEPTED' } });
    await expect(h.c.dpiaDecision.update({ where: { id: row.id }, data: { opinion: 'outro' } })).rejects.toThrow(); await expect(h.c.dpiaDecision.delete({ where: { id: row.id } })).rejects.toThrow(); await expect(h.c.dpia.delete({ where: { id } })).rejects.toThrow();
    expect(await h.c.dpiaDecision.findUnique({ where: { id: row.id } })).toEqual(row);
  });
  it('a mudança cria nova versão, que pede novo aceite', async () => {
    const id = await at('accepted'), next = (await cgdp.put(`/dpias/${id}`, k.dpia({ ...HIGH, version: await version(id) }))).body.id as number; expect(next).not.toBe(id); expect(await get(id)).toMatchObject({ status: 'ACCEPTED', current: false }); expect((await get(next)).status).toBe('PENDING'); await decide(next); expect((await get(next)).status).toBe('RISK_ANALYSIS');
  });
  it('vence depois da data, aparece no inventário e nos filtros, e avisa GRC, Encarregado e quem aceitou', async () => {
    const id = await at('accepted'), activityId = (await get(id)).activity.id as number, list = async (s: string) => (await dpo.get(`/dpias?size=100&status=${s}`)).body.items.some((i: { id: number }) => i.id === id), seen = async () => Promise.all(['ACCEPTED', 'ACCEPTANCE_DUE', 'ACCEPTANCE_EXPIRED'].map(list)), due = async () => (await dpo.get('/dashboard')).body.dpia.acceptanceDue as number, before = await due();
    expect(await seen()).toEqual([true, false, false]); expect(await told(grc, `acceptanceDue:${id}:`)).toBe(false);
    await move(id, addDays(today(), 30)); expect(await seen()).toEqual([true, true, false]); expect(await due()).toBe(before + 1); expect(await told(grc, `acceptanceDue:${id}:${addDays(today(), 30)}:30`)).toBe(true);
    await move(id, today()); expect((await get(id)).status).toBe('ACCEPTED'); expect(await told(grc, `acceptanceDue:${id}:${today()}:7`)).toBe(true);
    await move(id, addDays(today(), -1)); expect(await seen()).toEqual([false, true, true]); expect(await get(id, cgdp)).toMatchObject({ status: 'ACCEPTANCE_EXPIRED', can: { edit: true } }); expect((await cgdp.get(`/inventory/activities/${activityId}`)).body.dpia.status).toBe('ACCEPTANCE_EXPIRED');
    expect(await Promise.all([grc, dpo, ownerA, ownerB, cgdp].map((c) => told(c, `acceptanceDue:${id}:`)))).toEqual([true, true, true, false, false]);
  });
  it('a cópia completa leva o aceite e a restauração o devolve', async () => {
    const id = await at('accepted'), row = await h.c.dpiaDecision.findFirstOrThrow({ where: { dpiaId: id, decision: 'RISK_ACCEPTED' } }), job = await admin.post('/admin/backup/export/full'), file = [...h.files.entries()].find(([x]) => x.endsWith(job.body.id as string))![1];
    await cgdp.put(`/dpias/${id}`, k.dpia({ version: await version(id) })); expect((await admin.raw('/admin/backup/restore?confirmation=RESTAURAR', file)).status).toBe(200);
    expect(await h.c.dpiaDecision.findUnique({ where: { id: row.id } })).toEqual(row); expect(await get(id)).toMatchObject({ status: 'ACCEPTED', current: true }); await expect(h.c.dpiaDecision.delete({ where: { id: row.id } })).rejects.toThrow();
  });
});

describe('avisos, painel e perfil', () => {
  it('cada etapa avisa e conta para quem pode agir', async () => {
    const count = async () => (await grc.get('/dashboard')).body.dpia, before = await count(), id = await at('analysis'); expect((await count()).analysis).toBe(before.analysis + 1); expect(await Promise.all([grc, dpo, ownerA].map((c) => told(c, `riskAnalysis:${id}:`)))).toEqual([true, false, false]);
    await analyze(id); expect(await count()).toMatchObject({ analysis: before.analysis, acceptance: before.acceptance + 1 }); expect(await Promise.all([ownerA, ownerB, grc].map((c) => told(c, `riskAcceptance:${id}:`)))).toEqual([true, false, false]);
  });
  it('sem ninguém para aceitar, o DPIA para e o administrador é avisado', async () => {
    const id = await at('acceptance', HIGH, 'B'), stopped = async () => [await told(admin, `riskNoAcceptor:${id}:`), (await get(id)).acceptance.missing]; expect(await stopped()).toEqual([false, false]);
    await h.c.appUser.update({ where: { id: ownerB.userId! }, data: { active: false } }); expect(await stopped()).toEqual([true, true]); expect(await told(dpo, 'riskNoAcceptor')).toBe(false); expect(JSON.stringify((await admin.get('/notifications')).body.find((n: { key: string }) => n.key === `riskNoAcceptor:${id}:`).params)).toBe(JSON.stringify({ id, department: 'Departamento B' }));
    await h.c.appUser.update({ where: { id: ownerB.userId! }, data: { active: true } }); expect(await stopped()).toEqual([false, false]);
  });
  it('conta como parado quando quem poderia aceitar já participou', async () => {
    const all = await h.login('gestor-b', { reauth: true, groups: [GROUPS.risk, GROUPS.riskOwner, GROUPS.departmentB] }), id = await at('analysis', HIGH, 'B'); expect((await analyze(id, {}, all)).status).toBe(200); expect(await told(admin, `riskNoAcceptor:${id}:`)).toBe(true); ownerB = await h.login('gestor-b', { reauth: true });
  });
  it('aprovado antes da regra não muda e aparece no filtro próprio', async () => {
    const id = await k.sent(cgdp, HIGH); await h.owner.query("UPDATE dpia SET status = 'APPROVED', approved_at = now() WHERE id = $1", [id]); await h.c.dpiaDecision.create({ data: { dpiaId: id, decision: 'APPROVED', residualLevel: 4, inherentLevel: 5 } });
    const has = async (s: string) => (await dpo.get(`/dpias?size=100&status=${s}`)).body.items.some((i: { id: number }) => i.id === id); expect([await has('NO_ACCEPTANCE'), await has('APPROVED'), await has('ACCEPTED')]).toEqual([true, true, false]); expect(await get(id)).toMatchObject({ status: 'APPROVED', acceptance: { without: true } });
    const low = await k.sent(cgdp); await decide(low); expect((await dpo.get('/dpias?size=100&status=NO_ACCEPTANCE')).body.items.some((i: { id: number }) => i.id === low)).toBe(false);
  });
  it('com risco aceito, a atividade deixa de contar como sem DPIA aprovado', async () => {
    const draft = await k.draft(cgdp), v = (await cgdp.get(`/inventory/activities/${draft.activityId}`)).body; await cgdp.put(`/inventory/activities/${draft.activityId}`, k.activity(await dep(h, 'A'), { name: v.name, process: { id: v.processId }, version: v.version, dpiaNeed: 'REQUIRED' }));
    const count = async () => (await dpo.get('/dashboard')).body.dpia.withoutDpia as number, before = await count(); await cgdp.put(`/dpias/${draft.id}`, k.dpia({ ...HIGH, version: await version(draft.id) })); await decide(draft.id); await analyze(draft.id); expect(await count()).toBe(before); await accept(draft.id); expect(await count()).toBe(before - 1);
  });
  it('Riscos (GRC) consulta quatro módulos e não vê titular', async () => {
    const me = (await grc.get('/auth/me')).body; expect(me.levels).toEqual({ dashboard: 1, inventory: 1, lookup: 1, dpia: 1, requests: 0, admin: 0, audit: 0 }); expect(me.caps).toEqual({ reviewInventory: false, approveDpia: false, analyzeRisk: true, acceptRisk: false, export: false });
    const r = await dpo.post('/requests', k.request({ holderName: 'Nome Que Não Aparece', holderEmail: 'naoaparece@example.com' })); expect(r.status).toBe(201);
    for (const u of ['/requests', `/requests/${r.body.id}`, '/requests/form', '/audit', '/admin/users']) expect((await grc.get(u)).status).toBe(404);
    for (const u of ['/dashboard', '/notifications', '/dpias?size=100', '/inventory']) { const x = await grc.get(u); expect(x.status).toBe(200); expect(x.text).not.toMatch(/Nome Que Não Aparece|naoaparece@/); } expect((await grc.get('/dashboard')).body.requests).toBeNull();
  });
  it('a trilha registra as etapas, sem o texto dos pareceres', async () => {
    const secret = 'Texto livre que não pode ir para a trilha.', id = await at('analysis'); await analyze(id, { opinion: secret, conditions: secret }); await accept(id, { opinion: secret });
    const l = await h.c.auditEvent.findMany({ where: { entityType: 'dpia', entityId: String(id) }, orderBy: { id: 'asc' } }); expect(l.map((e) => e.action)).toEqual(expect.arrayContaining(['dpia_approved', 'dpia_risk_analyzed', 'dpia_risk_accepted'])); expect((await h.owner.query("SELECT string_agg(e::text, ' ') t FROM audit_event e")).rows[0].t).not.toContain(secret);
    expect(l.at(-1)).toMatchObject({ action: 'dpia_risk_accepted', after: { status: 'ACCEPTED', level: 4 } });
  });
  it('apagar a pessoa apaga também os grupos dela', async () => { const c = await h.login('colaborador-b'); expect((await h.c.appUser.findUniqueOrThrow({ where: { id: c.userId! } })).groups.length).toBeGreaterThan(0); await admin.del(`/admin/users/${c.userId}`); expect((await h.c.appUser.findUniqueOrThrow({ where: { id: c.userId! } })).groups).toEqual([]); });
});
