import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, toCsv, today } from '@csd/shared';
import { COLUMNS } from '../src/inventory/csv.js';
import { countItems, InventoryReader, needsReview } from '../src/inventory/reader.js';
import { type Client, createHarness, dep, type Harness, kit } from './harness.js';

let h: Harness, k: Awaited<ReturnType<typeof kit>>, A = 0, B = 0, cgdp: Client, dpo: Client, a: Client, b: Client, admin: Client;
beforeAll(async () => {
  h = await createHarness(); k = await kit(h); A = await dep(h, 'A'); B = await dep(h, 'B');
  [cgdp, dpo, a, b, admin] = await Promise.all([h.login('cgdp'), h.login('encarregado'), h.login('colaborador-a'), h.login('colaborador-b'), h.login('admin')]) as [Client, Client, Client, Client, Client];
});
afterAll(() => h.close());
let n = 0;
const create = async (c: Client, d: number, o: Record<string, unknown> = {}, opt: Record<string, unknown> = {}): Promise<number> => { const r = await c.post('/inventory/activities', k.activity(d, { name: `Atividade ${++n}`, ...o }, opt)); expect(r.body, JSON.stringify(r.body)).toHaveProperty('id'); return r.body.id as number; };
const file = (...rows: Partial<Record<(typeof COLUMNS)[number], string>>[]) => toCsv([[...COLUMNS], ...rows.map((r) => COLUMNS.map((c) => r[c] ?? ''))]);
const full = { Papel: 'Controlador', Finalidade: 'Finalidade A', 'Dados pessoais': 'Dado A', Titulares: 'Titular A', 'Base legal': 'Base A', Essencial: 'Sim', Descrição: 'Texto' };

describe('cadastro', () => {
  it('a devolução da atividade avisa só quem a enviou', async () => {
    const id = await create(a, A), v = (await cgdp.get(`/inventory/activities/${id}`)).body.version, told = async (c: Client) => (await c.get('/notifications')).body.some((n: { key: string }) => n.key.startsWith(`returned:a${id}:`));
    expect((await cgdp.post(`/inventory/activities/${id}/review`, { action: 'return', note: 'Rever', version: v })).status).toBe(200);
    expect(await Promise.all([a, cgdp, dpo, admin].map(told))).toEqual([true, false, false, false]);
  });
  it('a conferência do CSV mostra os processos novos, e o do colaborador vira sugestão', async () => {
    const f = file({ ...full, Departamento: 'Departamento A', Processo: 'Processo com ero', Atividade: 'Importada 1' }, { ...full, Departamento: 'Departamento A', Processo: 'PROCESSO COM ERO', Atividade: 'Importada 2' });
    const p = (await a.csv('/inventory/import/preview', f)).body; expect(p).toMatchObject({ created: 2, errors: [], processes: [{ department: 'Departamento A', name: 'PROCESSO COM ERO' }] });
    expect(await h.c.process.count({ where: { name: 'PROCESSO COM ERO' } })).toBe(0);
    expect((await a.csv(`/inventory/import/confirm?digest=${p.digest}`, f)).body.imported).toBe(2);
    expect(await h.c.process.findFirst({ where: { name: 'PROCESSO COM ERO' } })).toMatchObject({ status: 'SUGGESTED' });
    expect((await a.csv('/inventory/import/preview', f)).body.processes).toEqual([]);
  });
  it('grava em maiúsculas, como pendente de revisão', async () => {
    const id = await create(cgdp, A, { name: 'folha de pagamento' }), d = (await cgdp.get(`/inventory/activities/${id}`)).body;
    expect(d).toMatchObject({ name: 'FOLHA DE PAGAMENTO', status: 'PENDING' });
  });
  it('recusa ficha incompleta, dizendo o que falta', async () => {
    const r = await cgdp.post('/inventory/activities', k.activity(A, { name: 'X', role: null, essential: null }, { subjects: [], legalBases: [], purposes: [] }));
    expect(r.status).toBe(422); expect(r.body.details.map((x: { field: string }) => x.field).sort()).toEqual(['essential', 'legalBases', 'purposes', 'role', 'subjects']);
  });
  it('aceita atividade que não trata dados pessoais, mas não junto com dados', async () => {
    const none = { personalData: [], subjects: [], purposes: [], legalBases: [], systems: [] };
    await create(cgdp, A, { noPersonalData: true, role: null, essential: null }, none);
    expect((await cgdp.post('/inventory/activities', k.activity(A, { name: 'Y', noPersonalData: true }))).status).toBe(422);
  });
  it('não essencial exige justificativa', async () => {
    expect((await cgdp.post('/inventory/activities', k.activity(A, { name: 'Z', essential: false }))).status).toBe(422);
    await create(cgdp, A, { essential: false }, { nonEssentialReasons: k.ref(k.ids.reason) });
  });
  it('item digitado entra como sugestão, sem virar oficial', async () => {
    await create(cgdp, A, {}, { systems: [{ text: 'Sistema Novo' }] });
    expect(await h.c.optionItem.findFirst({ where: { name: 'Sistema Novo' } })).toMatchObject({ status: 'SUGGESTED' });
    expect((await cgdp.get('/inventory/form')).body.lists.systems.map((x: { name: string }) => x.name)).not.toContain('Sistema Novo');
  });
  it('recusa campo desconhecido, item de outra lista e id inválido', async () => {
    expect((await cgdp.post('/inventory/activities', { ...k.activity(A), status: 'REVIEWED' })).status).toBe(422);
    expect((await cgdp.post('/inventory/activities', k.activity(A, { name: 'W' }, { systems: k.ref(k.ids.cpf) }))).status).toBe(422);
    expect((await cgdp.get("/inventory/activities/1'%20OR%201=1")).status).toBe(422);
  });
  it('duplo clique com a mesma chave grava uma vez', async () => {
    const body = k.activity(A, { name: 'Única' }), r = await Promise.all([1, 2, 3].map(() => cgdp.post('/inventory/activities', body).set('Idempotency-Key', 'chave-repetida-1')));
    expect(new Set(r.map((x) => x.body.id)).size).toBe(1);
  });
  it('duas edições ao mesmo tempo: a segunda recebe conflito', async () => {
    const id = await create(cgdp, A), { version, processId } = (await cgdp.get(`/inventory/activities/${id}`)).body;
    const r = await Promise.all([cgdp, dpo].map((c, i) => c.put(`/inventory/activities/${id}`, k.activity(A, { description: `d${i}`, version, process: { id: processId }, name: `Conflito ${id}` }))));
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
  });
});

describe('revisão do CGDP', () => {
  it('quem editou por último não revisa, e a tentativa fica na trilha', async () => {
    const id = await create(cgdp, A), r = await cgdp.post(`/inventory/activities/${id}/review`, { action: 'confirm', version: 0 });
    expect(r.body.code).toBe('SELF_REVIEW');
    expect(await h.c.auditEvent.count({ where: { entityId: String(id), result: 'denied' } })).toBe(1);
  });
  it('confirma, e a edição volta para pendente', async () => {
    const id = await create(cgdp, A);
    expect((await dpo.post(`/inventory/activities/${id}/review`, { action: 'confirm', version: 0 })).status).toBe(200);
    const d = (await dpo.get(`/inventory/activities/${id}`)).body;
    expect(d.status).toBe('REVIEWED');
    expect((await cgdp.put(`/inventory/activities/${id}`, k.activity(A, { name: d.name, description: 'nova', version: d.version, process: { id: d.processId } }))).status).toBe(200);
    expect((await dpo.get(`/inventory/activities/${id}`)).body.status).toBe('PENDING');
  });
  it('devolver exige observação', async () => {
    const id = await create(cgdp, A);
    expect((await dpo.post(`/inventory/activities/${id}/review`, { action: 'return', version: 0 })).status).toBe(422);
    expect((await dpo.post(`/inventory/activities/${id}/review`, { action: 'return', note: 'Confirmar a base legal', version: 0 })).status).toBe(200);
    expect((await dpo.get(`/inventory/activities/${id}`)).body.status).toBe('RETURNED');
  });
  it('duas decisões simultâneas: só uma vale', async () => {
    const id = await create(a, A), r = await Promise.all([cgdp, dpo].map((c) => c.post(`/inventory/activities/${id}/review`, { action: 'confirm', version: 0 })));
    expect(r.filter((x) => x.status === 200).length).toBe(1);
  });
  it('administrador e colaborador não revisam', async () => {
    const id = await create(cgdp, A);
    for (const c of [admin, a]) expect((await c.post(`/inventory/activities/${id}/review`, { action: 'confirm', version: 0 })).status).toBe(404);
  });
  it('vence após a validade', async () => {
    const id = await create(cgdp, A); await dpo.post(`/inventory/activities/${id}/review`, { action: 'confirm', version: 0 });
    await h.c.activity.update({ where: { id }, data: { reviewedAt: new Date(Date.now() - 366 * 86_400_000) } });
    expect((await dpo.get(`/inventory/activities/${id}`)).body.displayStatus).toBe('EXPIRED');
  });
  it('o início do próximo ciclo, definido na Administração, muda o vencimento e o aviso', async () => {
    const id = await create(cgdp, A), adm = await h.login('admin', { reauth: true }), get = async () => (await dpo.get(`/inventory/activities/${id}`)).body, due = async () => (await dpo.get('/notifications')).body.filter((n: { key: string }) => n.key.startsWith(`reviewDue:${id}:`)).length;
    const set = async (reviewCycleStart: string) => { const { version, value } = (await adm.get('/admin/parameters/deadlines')).body; return (await adm.put('/admin/parameters/deadlines', { version, value: { ...value, reviewCycleStart } })).status; };
    await dpo.post(`/inventory/activities/${id}/review`, { action: 'confirm', version: 0 }); expect(await get()).toMatchObject({ validUntil: addDays(today(), 365), expiresInDays: 365, expiring: false });
    expect(await set(addDays(today(), 250))).toBe(204); expect(await get()).toMatchObject({ displayStatus: 'REVIEWED', validUntil: addDays(today(), 249), expiring: false }); expect(await due()).toBe(0);
    expect(await set(addDays(today(), 20))).toBe(204); expect(await get()).toMatchObject({ displayStatus: 'REVIEWED', expiresInDays: 19, expiring: true }); expect(await due()).toBe(1);
    // O ciclo começou hoje: a revisão de ontem venceu, e a atividade pode ser marcada de novo.
    await h.c.activity.update({ where: { id }, data: { reviewedAt: new Date(Date.now() - 86_400_000) } }); expect(await set(today())).toBe(204); expect(await get()).toMatchObject({ displayStatus: 'EXPIRED', can: { review: true } });
    expect((await dpo.post(`/inventory/activities/${id}/review`, { action: 'confirm', version: (await get()).version })).status).toBe(200); expect(await get()).toMatchObject({ displayStatus: 'REVIEWED', validUntil: addDays(today(), 364) });
    expect(await set('2027-02-30')).toBe(422); expect(await set('')).toBe(204);
  });
});

describe('separação entre departamentos', () => {
  let idB = 0; const secret = 'SEGREDO DO B';
  beforeAll(async () => { idB = await create(b, B, { name: secret, process: { name: 'Processo do B' } }, { systems: k.ref(k.ids.sysB) }); });
  it('colaborador A não vê B em lista, busca, totais, consulta, painel nem avisos', async () => {
    for (const u of ['/inventory', `/inventory?q=${encodeURIComponent('segredo')}`, '/inventory/form', '/lookup?dimension=systems', '/notifications', `/lookup?dimension=systems&itemId=${k.ids.sysB}`]) {
      const r = await a.get(u); expect(r.status, u).toBe(200); expect(r.text, u).not.toContain(secret); expect(r.text, u).not.toContain('Departamento B');
    }
    const seen = (await a.get('/inventory/totals')).body.total;
    expect(seen).toBe(await h.c.activity.count({ where: { process: { departmentId: A } } }));
    expect((await a.get('/dashboard')).status).toBe(404);
  });
  it('404 igual ao de registro inexistente', async () => {
    const x = await a.get(`/inventory/activities/${idB}`), y = await a.get('/inventory/activities/999999');
    expect([x.status, x.body.code]).toEqual([y.status, y.body.code]); expect(x.status).toBe(404);
  });
  it('não edita, não cria nem move para B', async () => {
    expect((await a.put(`/inventory/activities/${idB}`, k.activity(B, { version: 0 }))).status).toBe(404);
    expect((await a.post('/inventory/activities', k.activity(B))).status).toBeGreaterThanOrEqual(404);
    const own = await create(a, A), d = (await a.get(`/inventory/activities/${own}`)).body, moved = await a.put(`/inventory/activities/${own}`, k.activity(B, { version: d.version, process: { id: d.processId } }));
    expect(moved.status).toBe(422); expect(moved.body.details).toEqual([{ field: 'departmentId', code: 'INVALID' }]);
    expect((await h.c.activity.findUniqueOrThrow({ where: { id: own }, include: { process: true } })).process.departmentId).toBe(A);
  });
  it('quem alcança todos os departamentos move o processo inteiro', async () => {
    const id = await create(cgdp, A, { process: { name: 'A mover' } }), other = await create(cgdp, A, { process: { name: 'A mover' } }), d = (await cgdp.get(`/inventory/activities/${id}`)).body;
    expect((await cgdp.put(`/inventory/activities/${id}`, k.activity(B, { name: d.name, version: d.version, process: { id: d.processId } }))).status).toBe(200);
    expect((await cgdp.get(`/inventory/activities/${other}`)).body.departmentId).toBe(B);
  });
  it('não usa processo de B pelo id', async () => {
    const p = await h.c.process.findFirstOrThrow({ where: { departmentId: B } });
    expect((await a.post('/inventory/activities', k.activity(A, { name: 'Q', process: { id: p.id } }))).status).toBeGreaterThanOrEqual(400);
  });
  it('não exporta', async () => expect((await a.post('/inventory/export/csv')).status).toBe(404));
  it('importa só para o próprio departamento', async () => {
    const r = await a.csv('/inventory/import/preview', file({ Departamento: 'Departamento B', Processo: 'P', Atividade: 'I', ...full }, { ID: String(idB), Departamento: 'Departamento B', Processo: 'Processo do B', Atividade: secret, Descrição: 'x' }));
    expect(r.body.created + r.body.updated).toBe(0); expect(r.body.errors.length).toBe(2);
  });
});

describe('importação', () => {
  const row = { Departamento: 'Departamento A', Processo: 'Importado', Atividade: 'Linha 1', ...full };
  it('a prévia não grava; a confirmação grava tudo de uma vez', async () => {
    const f = file(row, { ...row, Atividade: 'Linha 2', Sistemas: 'Sistema A; Sistema Importado' }, { ...row, Atividade: 'Linha 3', Departamento: 'Inexistente' }, { ...row, Atividade: 'Linha 1' });
    const before = await h.c.activity.count(), p = await cgdp.csv('/inventory/import/preview', f);
    expect(p.body).toMatchObject({ created: 2, updated: 0 }); expect(p.body.errors.map((e: { line: number; code: string }) => [e.line, e.code])).toEqual([[4, 'DEPARTMENT_UNKNOWN'], [5, 'ROW_REPEATED']]);
    expect(await h.c.activity.count()).toBe(before);
    expect((await cgdp.csv(`/inventory/import/confirm?digest=${p.body.digest}`, f)).status).toBe(200);
    expect(await h.c.activity.count()).toBe(before + 2);
    expect(await h.c.optionItem.findFirst({ where: { name: 'Sistema Importado' } })).toMatchObject({ status: 'SUGGESTED' });
  });
  it('célula vazia mantém o valor; situação do arquivo é ignorada', async () => {
    const f = file({ Departamento: 'Departamento A', Processo: 'Importado', Atividade: 'Linha 1', Descrição: 'Descrição nova', Situação: 'Revisado pelo CGDP' }), p = await cgdp.csv('/inventory/import/preview', f);
    expect(p.body).toMatchObject({ created: 0, updated: 1, errors: [] });
    await cgdp.csv(`/inventory/import/confirm?digest=${p.body.digest}`, f);
    const x = await h.c.activity.findFirstOrThrow({ where: { name: 'LINHA 1' }, include: { options: true } });
    expect(x).toMatchObject({ description: 'Descrição nova', status: 'PENDING' }); expect(x.options.length).toBeGreaterThan(3);
  });
  it('arquivo exportado volta sem mudança', async () => {
    const e = await dpo.post('/inventory/export/csv'), out = await dpo.get(`/exports/${e.body.id}/file`).buffer(true).parse((r, cb) => { const c: Buffer[] = []; r.on('data', (d: Buffer) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); });
    const p = await dpo.csv('/inventory/import/preview', out.body as Buffer);
    expect(p.body).toMatchObject({ created: 0, updated: 0, errors: [] }); expect(p.body.unchanged).toBe(await h.c.activity.count());
  });
  it('recusa se os dados mudaram depois da prévia', async () => {
    const f = file({ ...row, Descrição: 'Outra' }), p = await cgdp.csv('/inventory/import/preview', f);
    await h.c.activity.updateMany({ where: { name: 'LINHA 1' }, data: { version: { increment: 1 } } });
    expect((await cgdp.csv(`/inventory/import/confirm?digest=${p.body.digest}`, f)).body.code).toBe('IMPORT_CHANGED');
  });
  it('lê Windows-1252 com vírgula', async () => {
    const p = await cgdp.csv('/inventory/import/preview', Buffer.from('Departamento,Processo,Atividade,Descrição\r\nDepartamento A,Importado,Linha 1,Ação e coração\r\n', 'latin1'));
    expect(p.body).toMatchObject({ updated: 1, errors: [] });
  });
  it.each([['vazio', ''], ['sem colunas', 'a;b\n1;2'], ['aspas abertas', 'Departamento;Processo;Atividade\n"x;y;z'], ['linhas demais', `Departamento;Processo;Atividade\n${'a;b;c\n'.repeat(2001)}`]])('recusa arquivo %s', async (_n, f) => { const r = await cgdp.csv('/inventory/import/preview', f || ' '); expect(r.status).toBe(422); expect(r.body.code).toMatch(/^CSV_/); });
  it('recusa arquivo grande', async () => expect((await cgdp.csv('/inventory/import/preview', 'x'.repeat(2_200_000))).status).toBe(413));
  it('neutraliza fórmula na exportação e desfaz na volta', async () => {
    const id = await create(cgdp, A, { description: '=HYPERLINK("http://mal.example")' }), e = await dpo.post(`/inventory/activities/${id}/export/csv`), t = [...h.files.entries()].find(([x]) => x.endsWith(e.body.id))![1].toString('utf8');
    expect(t.charCodeAt(0)).toBe(0xfeff); expect(t).not.toMatch(/[;"]=HYPERLINK/); expect(t).toContain("'=HYPERLINK");
    expect((await dpo.csv('/inventory/import/preview', t)).body.unchanged).toBe(1);
  });
  it('gera PDF', async () => { const e = await dpo.post('/inventory/export/pdf'); expect([...h.files.entries()].find(([x]) => x.endsWith(e.body.id))![1].subarray(0, 5).toString()).toBe('%PDF-'); });
  it('só quem pediu baixa o arquivo', async () => { const e = await dpo.post('/inventory/export/csv'); expect((await cgdp.get(`/exports/${e.body.id}/file`)).status).toBe(404); expect((await cgdp.get(`/exports/${e.body.id}`)).status).toBe(404); });
});

describe('consulta de dados', () => {
  it('totais iguais aos do inventário, em todas as dimensões', async () => {
    for (const d of ['personalData', 'sensitiveData', 'systems', 'legalBases', 'sources', 'subjects', 'sharing']) {
      const r = (await dpo.get(`/lookup?dimension=${d}`)).body, real = (await h.c.activityOption.findMany({ where: { field: d }, distinct: ['activityId'] })).length;
      expect(r.total, d).toBe(real);
      for (const v of r.values as { id: number; count: number }[]) expect(v.count).toBe(await h.c.activityOption.count({ where: { field: d, itemId: v.id } }));
    }
  });
  it('avisa sobre legítimo interesse com dado sensível', async () => {
    await create(cgdp, A, {}, { legalBases: k.ref(k.ids.legit), sensitiveData: k.ref(k.ids.health) });
    expect((await dpo.get(`/lookup?dimension=legalBases&itemId=${k.ids.legit}`)).body.sensitiveWithLegitimateInterest).toBe(1);
  });
  it('exporta todos os registros do filtro', async () => {
    const e = await dpo.post(`/lookup/export/csv?dimension=systems&itemId=${k.ids.sysA}`), t = [...h.files.entries()].find(([x]) => x.endsWith(e.body.id))![1].toString('utf8');
    expect(t.trim().split('\r\n').length - 1).toBe(await h.c.activityOption.count({ where: { field: 'systems', itemId: k.ids.sysA } }));
  });
});

describe('leitura resumida, para listas grandes', () => {
  it('somas e linhas do banco são iguais às fichas, no total e por departamento', async () => {
    const reader = h.service(InventoryReader), day = (n: number) => new Date(Date.now() - n * 86_400_000), ids: number[] = [];
    for (const d of [A, B]) for (const n of [5, 340, 364, 365, 366, 700]) { const id = await create(cgdp, d); ids.push(id); await h.c.activity.update({ where: { id }, data: { status: 'REVIEWED', reviewedAt: day(n) } }); }
    await h.c.activity.update({ where: { id: ids[0]! }, data: { status: 'RETURNED' } });
    // Virada do dia em São Paulo: 02h30 UTC ainda é o dia anterior.
    await h.c.activity.update({ where: { id: ids[1]! }, data: { reviewedAt: new Date(`${addDays(today(), -365)}T02:30:00Z`) } });
    const fields = ['personalData', 'sensitiveData', 'systems', 'legalBases', 'controls'] as const, short = (l: { id: number; version: number; displayStatus: string; expiresInDays: number | null; reviewedAt: string | null }[]) => l.map((x) => [x.id, x.version, x.displayStatus, x.expiresInDays, x.reviewedAt]);
    for (const scope of ['all', [A], [B], []] as ('all' | number[])[]) {
      const full = await reader.load(scope), withA = full.filter((x) => x.options.systems.some((i) => i.id === k.ids.sysA));
      expect(await reader.totals(scope)).toEqual({ total: full.length, pending: full.filter(needsReview).length });
      expect(await reader.items(scope, fields)).toEqual(Object.fromEntries(fields.map((f) => [f, countItems(full, f)])));
      expect(await reader.items(scope, fields, { field: 'systems', itemId: k.ids.sysA })).toEqual(Object.fromEntries(fields.map((f) => [f, countItems(withA, f)])));
      expect(await reader.count(scope, { field: 'systems', itemId: k.ids.sysA }, { field: 'sensitiveData' })).toBe(withA.filter((x) => x.options.sensitiveData.length).length);
      expect(short(await reader.lines(scope))).toEqual(short(full));
      const due = (x: { status: string; expiresInDays: number | null }) => x.status === 'RETURNED' || (x.expiresInDays !== null && x.expiresInDays <= 30);
      expect(short((await reader.due(scope)).filter(due))).toEqual(short(full.filter(due)));
    }
    expect((await reader.load([A])).length).toBeLessThan((await reader.load('all')).length);
  });
  it('a ficha pedida só com alguns campos não traz os outros', async () => {
    const [one] = await h.service(InventoryReader).load([A], {}, undefined, { fields: ['personalData'], take: 1 });
    expect(one!.options.personalData.length).toBeGreaterThan(0); expect(one!.options.systems).toEqual([]);
  });
});
