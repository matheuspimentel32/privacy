import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodeText, joinCells, parseCsv, splitCells, toCsv } from '@csd/shared';
import { COLUMNS } from '../src/inventory/csv.js';
import { type Client, createHarness, dep, type Harness, kit } from './harness.js';

let h: Harness, k: Awaited<ReturnType<typeof kit>>, A = 0, cgdp: Client, dpo: Client, a: Client, b: Client, admin: Client, brazil = 0, usa = 0, eu = 0;
const RULE = 'Norma fictícia nº 1';
beforeAll(async () => {
  h = await createHarness(); k = await kit(h); A = await dep(h, 'A');
  [cgdp, dpo, a, b, admin] = await Promise.all([h.login('cgdp'), h.login('encarregado'), h.login('colaborador-a'), h.login('colaborador-b'), h.login('admin', { reauth: true })]) as [Client, Client, Client, Client, Client];
  [brazil, usa, eu] = await h.items('locations', { name: 'Brasil', marker: 'brazil' }, 'País X', 'Bloco Y') as [number, number, number];
  await h.c.optionItem.update({ where: { id: eu }, data: { recognition: RULE, recognizedOn: new Date('2026-01-26') } });
});
afterAll(() => h.close());
type Row = { country: { id: number } | { text: string }; mechanism?: string | null; contractRef?: string; explanation?: string };
let n = 0;
const body = (places: number[], transfers: Row[], o: Record<string, unknown> = {}) => k.activity(A, { name: `Atividade ${++n}`, transfers, ...o }, { locations: k.ref(...places) });
const post = (places: number[], transfers: Row[], o: Record<string, unknown> = {}, c = cgdp) => c.post('/inventory/activities', body(places, transfers, o));
const make = async (places: number[], transfers: Row[], o: Record<string, unknown> = {}, c = cgdp): Promise<number> => { const r = await post(places, transfers, o, c); expect(r.body, JSON.stringify(r.body)).toHaveProperty('id'); return r.body.id as number; };
const get = async (id: number, c = cgdp) => (await c.get(`/inventory/activities/${id}`)).body;
const bad = (r: { status: number; body: { details?: { field: string; code: string }[] } }) => { expect(r.status).toBe(422); return (r.body.details ?? []).map((x) => `${x.field} ${x.code}`); };
/** Atividade como as cadastradas antes desta regra: país fora do Brasil, sem garantia. */
const old = async (): Promise<number> => { const id = await make([usa], [{ country: { id: usa }, mechanism: 'UNKNOWN' }]); await h.c.activityTransfer.deleteMany({ where: { activityId: id } }); return id; };
const names = async (c: Client, status: string): Promise<number[]> => (await c.get(`/inventory?status=${status}`)).body.departments.flatMap((d: { processes: { activities: { id: number }[] }[] }) => d.processes.flatMap((p) => p.activities.map((x) => x.id)));
const told = async (c: Client, id: number): Promise<boolean> => (await c.get('/notifications')).body.some((x: { key: string }) => x.key.startsWith(`transferUnknown:${id}:`));

describe('garantia por país', () => {
  it('só com local no Brasil, não pede nada; sem dados pessoais, também não', async () => {
    expect(await get(await make([brazil], []))).toMatchObject({ transfers: [], transferPending: [] });
    const none = { personalData: [], subjects: [], purposes: [], legalBases: [], systems: [], locations: k.ref(usa) }, r = await cgdp.post('/inventory/activities', k.activity(A, { name: 'Sem dados', noPersonalData: true, role: null, essential: null }, none));
    expect(await get(r.body.id as number)).toMatchObject({ transfers: [], transferPending: [] });
  });
  it('dois países exigem garantia para cada um', async () => {
    expect(bad(await post([brazil, usa, eu], []))).toEqual([`transfer:i${usa}:mechanism REQUIRED`, `transfer:i${eu}:mechanism REQUIRED`]);
    expect(bad(await post([usa, eu], [{ country: { id: eu }, mechanism: 'RECOGNIZED' }]))).toEqual([`transfer:i${usa}:mechanism REQUIRED`]);
    const d = await get(await make([usa, eu], [{ country: { id: eu }, mechanism: 'RECOGNIZED' }, { country: { id: usa }, mechanism: 'CONSENT' }]));
    expect(d.transfers).toEqual([{ itemId: usa, country: 'País X', mechanism: 'CONSENT', contractRef: '', explanation: '' }, { itemId: eu, country: 'Bloco Y', mechanism: 'RECOGNIZED', contractRef: '', explanation: '' }]);
  });
  it.each(['STANDARD_CLAUSES', 'SPECIFIC_CLAUSES', 'GROUP_RULES'])('%s sem referência do contrato é recusada', async (mechanism) => {
    for (const contractRef of ['', '   ']) expect(bad(await post([usa], [{ country: { id: usa }, mechanism, contractRef }]))).toEqual([`transfer:i${usa}:contractRef REQUIRED`]);
    expect((await get(await make([usa], [{ country: { id: usa }, mechanism, contractRef: 'Contrato 1/2026' }]))).transfers[0].contractRef).toBe('Contrato 1/2026');
  });
  it('o banco também recusa contrato vazio, explicação curta e garantia desconhecida', async () => {
    const activityId = await make([brazil], []), q = (m: string, ref: string, why: string) => h.owner.query('INSERT INTO activity_transfer VALUES ($1, $2, $3, $4, $5)', [activityId, usa, m, ref, why]);
    for (const x of [['STANDARD_CLAUSES', '', ''], ['OTHER', '', 'curta'], ['INVENTADA', 'x', '']] as [string, string, string][]) await expect(q(...x)).rejects.toThrow(/activity_transfer_/);
  });
  it('"Outra hipótese" pede explicação de 20 a 600 caracteres, e nas demais ela é descartada', async () => {
    const at = (explanation: string, mechanism = 'OTHER') => post([usa], [{ country: { id: usa }, mechanism, explanation }]);
    expect(bad(await at('curta'))).toEqual([`transfer:i${usa}:explanation TOO_SHORT`]); expect((await at('x'.repeat(601))).status).toBe(422);
    expect((await at('Cumprimento de obrigação legal.')).status).toBe(201); expect((await get((await at('Texto que não se aplica aqui.', 'CONSENT')).body.id as number)).transfers[0].explanation).toBe('');
  });
  it('recusa contrato longo, CPF e e-mail', async () => {
    const at = (contractRef: string) => post([usa], [{ country: { id: usa }, mechanism: 'STANDARD_CLAUSES', contractRef }]);
    expect((await at('x'.repeat(201))).status).toBe(422); for (const x of ['Contrato de 123.456.789-09', 'Pedir a pessoa@example.com']) expect(bad(await at(x))).toEqual([`transfer:i${usa}:contractRef HOLDER_DATA`]);
    expect(bad(await post([usa], [{ country: { id: usa }, mechanism: 'OTHER', explanation: 'Autorizado por pessoa@example.com em contrato.' }]))).toEqual([`transfer:i${usa}:explanation HOLDER_DATA`]);
  });
  it('recusa país repetido, fora da localização, o Brasil, garantia inventada e anexo', async () => {
    const row = { country: { id: usa }, mechanism: 'CONSENT' };
    for (const rows of [[row, row], [row, { ...row, country: { id: eu } }], [row, { ...row, country: { id: brazil } }]]) expect(bad(await post([brazil, usa], rows))).toEqual(['transfers INVALID']);
    for (const x of [{ mechanism: 'INVENTADA' }, { file: 'contrato.pdf' }, { attachment: 'AAAA' }]) expect((await post([usa], [{ ...row, ...x }])).status).toBe(422);
  });
  it('país digitado na hora entra como sugestão, já com a garantia', async () => {
    const r = await cgdp.post('/inventory/activities', k.activity(A, { name: 'Com país novo', transfers: [{ country: { text: 'país  novo' }, mechanism: 'UNKNOWN' }] }, { locations: [{ text: 'País Novo' }] }));
    expect((await get(r.body.id as number)).transfers).toMatchObject([{ country: 'País Novo', mechanism: 'UNKNOWN' }]);
  });
  it('quem não edita o departamento não altera, e o contrato não vai para a trilha', async () => {
    const id = await make([usa], [{ country: { id: usa }, mechanism: 'STANDARD_CLAUSES', contractRef: 'Contrato sigiloso 77' }], {}, a);
    for (const c of [b, dpo]) { const r = await c.get(`/inventory/activities/${id}`); if (c === b) { expect(r.status).toBe(404); expect((await b.put(`/inventory/activities/${id}`, { ...body([usa], []), version: 0 })).status).toBe(404); } else expect(r.body.transfers).toHaveLength(1); }
    const e = await h.c.auditEvent.findFirstOrThrow({ where: { action: 'activity_created', entityId: String(id) } }); expect(JSON.stringify([e.before, e.after, e.reason])).not.toContain('sigiloso'); expect(e.after).toMatchObject({ transfers: ['País X: STANDARD_CLAUSES'], contractRef: '[texto não registrado]' });
  });
});

describe('país reconhecido pela ANPD', () => {
  it('sem a marca no cadastro, a escolha é recusada', async () => {
    expect(bad(await post([usa], [{ country: { id: usa }, mechanism: 'RECOGNIZED' }]))).toEqual([`transfer:i${usa}:mechanism NOT_RECOGNIZED`]);
  });
  it('o administrador marca com norma e data; a perda da marca vira pendência', async () => {
    const item = async () => (await admin.get('/admin/lists/locations/items')).body.find((i: { id: number }) => i.id === usa), put = async (o: Record<string, unknown>, c = admin) => { const { id: _i, used: _u, ...i } = await item(); return c.put(`/admin/items/${usa}`, { ...i, ...o }); };
    expect(bad(await put({ recognition: RULE }))).toEqual(['recognizedOn REQUIRED']); expect(bad(await put({ recognizedOn: '2026-01-26' }))).toEqual(['recognition REQUIRED']); expect((await put({ recognition: RULE, recognizedOn: '2026-02-31' })).status).toBe(422);
    expect([403, 404]).toContain((await put({ recognition: RULE, recognizedOn: '2026-01-26' }, cgdp)).status);
    expect((await put({ recognition: RULE, recognizedOn: '2026-01-26' })).status).toBe(200); expect(await item()).toMatchObject({ recognition: RULE, recognizedOn: '2026-01-26' });
    expect(await h.c.auditEvent.findFirst({ where: { action: 'option_updated', entityId: String(usa) } })).toMatchObject({ severity: 6, after: { recognition: RULE, recognizedOn: '2026-01-26' } });
    const id = await make([usa], [{ country: { id: usa }, mechanism: 'RECOGNIZED' }]); expect((await get(id)).transferPending).toEqual([]); expect(await names(cgdp, 'transfer')).not.toContain(id);
    expect((await put({ recognition: '', recognizedOn: '' })).status).toBe(200); expect((await get(id)).transferPending).toEqual([{ country: 'País X', kind: 'REVOKED' }]); expect(await names(cgdp, 'transfer')).toContain(id);
  });
  it('só país recebe a marca, e o Brasil não', async () => {
    const add = (list: string, o: Record<string, unknown>) => admin.post(`/admin/lists/${list}/items`, { name: `Item ${++n}`, recognition: RULE, recognizedOn: '2026-01-26', ...o });
    const id = (await add('systems', {})).body.id as number; expect(await h.c.optionItem.findUnique({ where: { id } })).toMatchObject({ recognition: '', recognizedOn: null });
    expect(bad(await add('locations', { marker: 'brazil' }))).toEqual(['recognition INVALID']); await expect(h.owner.query(`UPDATE option_item SET recognition = 'x' WHERE id = ${id}`)).rejects.toThrow(/option_item_recognition/);
  });
  it('a planilha de Cadastros leva e traz a norma e a data', async () => {
    const H = ['Lista', 'Nome', 'Reconhecido pela ANPD (norma)', 'Data da norma'], prev = async (...r: string[][]) => { const f = toCsv([H, ...r]); return { f, p: (await admin.csv('/admin/lists/import/preview', f)).body }; };
    expect((await prev(['Localização', 'P1', RULE, ''], ['Localização', 'P2', RULE, '31/02/2026'], ['Sistemas e repositórios', 'S1', RULE, '26/01/2026'])).p.errors.map((e: { field: string }) => e.field)).toEqual(['Data da norma', 'Data da norma', 'Reconhecido pela ANPD (norma)']);
    const { f, p } = await prev(['Localização', 'Bloco Z', RULE, '26/01/2026']); expect(p).toMatchObject({ created: 1, errors: [] }); expect((await admin.csv(`/admin/lists/import/confirm?digest=${p.digest}`, f)).status).toBe(200);
    expect(await h.c.optionItem.findFirst({ where: { name: 'Bloco Z' } })).toMatchObject({ recognition: RULE, recognizedOn: new Date('2026-01-26') }); expect((await admin.csv('/admin/lists/import/preview', f)).body.unchanged).toBe(1);
  });
  it('a planilha pronta da União Europeia importa sem erro', async () => {
    const { readFileSync } = await import('node:fs'), f = readFileSync(new URL('../../../docs/cadastros/paises-reconhecidos-anpd.csv', import.meta.url)), p = (await admin.csv('/admin/lists/import/preview', f)).body;
    expect(p).toMatchObject({ created: 1, errors: [] }); expect((await admin.csv(`/admin/lists/import/confirm?digest=${p.digest}`, f)).status).toBe(200);
    expect(await h.c.optionItem.findFirst({ where: { name: 'União Europeia' } })).toMatchObject({ listKey: 'locations', recognition: 'Resolução CD/ANPD nº 32', recognizedOn: new Date('2026-01-26') });
  });
});

describe('pendência', () => {
  it('"Ainda não sei" salva, avisa só o Encarregado e aparece no Painel até ser definida', async () => {
    const n0 = (await dpo.get('/dashboard')).body.inventory.transfer as number, id = await make([usa], [{ country: { id: usa }, mechanism: 'UNKNOWN' }], {}, a), d = await get(id);
    expect(d.transferPending).toEqual([{ country: 'País X', kind: 'UNKNOWN' }]); expect((await dpo.get('/dashboard')).body.inventory.transfer).toBe(n0 + 1);
    expect(await Promise.all([dpo, cgdp, a, b, admin].map((c) => told(c, id)))).toEqual([true, false, false, false, false]);
    expect((await dpo.put(`/inventory/activities/${id}`, { ...body([usa], [{ country: { id: usa }, mechanism: 'CONSENT' }], { name: d.name }), process: { id: d.processId }, version: d.version })).status).toBe(200);
    expect((await get(id)).transferPending).toEqual([]); expect(await told(dpo, id)).toBe(false); expect((await dpo.get('/dashboard')).body.inventory.transfer).toBe(n0);
  });
  it('atividade antiga fica válida, com pendência, e a próxima edição pede a garantia', async () => {
    const id = await old(), d = await get(id); expect(d).toMatchObject({ status: 'PENDING', transfers: [], transferPending: [{ country: 'País X', kind: 'MISSING' }] });
    expect(await told(dpo, id)).toBe(false); expect(await names(cgdp, 'transfer')).toContain(id); expect(await names(b, 'transfer')).not.toContain(id); expect((await (await h.login('gestor-b')).get('/dashboard')).body.inventory.transfer).toBe(0);
    expect((await dpo.post(`/inventory/activities/${id}/review`, { action: 'confirm', version: d.version })).status).toBe(200);
    expect(bad(await cgdp.put(`/inventory/activities/${id}`, { ...body([usa], [], { name: d.name }), process: { id: d.processId }, version: d.version + 1 }))).toEqual([`transfer:i${usa}:mechanism REQUIRED`]);
  });
  it('o filtro da lista e a ficha dizem o mesmo', async () => {
    const all = await h.c.activity.findMany({ select: { id: true } }), byCard: number[] = []; for (const x of all) if ((await get(x.id)).transferPending.length) byCard.push(x.id);
    expect((await names(cgdp, 'transfer')).sort((x, y) => x - y)).toEqual(byCard.sort((x, y) => x - y)); expect(byCard.length).toBeGreaterThan(1);
  });
  it('mesclar o país sugerido leva a garantia junto', async () => {
    const r = await cgdp.post('/inventory/activities', k.activity(A, { name: 'Para mesclar', transfers: [{ country: { text: 'Pais Xis' }, mechanism: 'CONSENT' }] }, { locations: [{ text: 'Pais Xis' }] })), from = await h.c.optionItem.findFirstOrThrow({ where: { name: 'Pais Xis' } });
    expect((await admin.post(`/admin/suggestions/${from.id}/merge`, { targetId: usa })).status).toBeLessThan(300); expect((await get(r.body.id as number)).transfers).toMatchObject([{ itemId: usa, mechanism: 'CONSENT' }]);
  });
});

describe('importação, exportação e consulta', () => {
  const T = ['País da transferência', 'Garantia da transferência', 'Contrato da transferência', 'Explicação da transferência'] as const, base = { Departamento: 'Departamento A', Processo: 'Importado', Papel: 'Controlador', Finalidade: 'Finalidade A', 'Dados pessoais': 'Dado A', Titulares: 'Titular A', 'Base legal': 'Base A', Essencial: 'Sim', Descrição: 'Texto' };
  const file = (...rows: Partial<Record<(typeof COLUMNS)[number], string>>[]) => toCsv([[...COLUMNS], ...rows.map((r) => COLUMNS.map((c) => r[c] ?? ''))]), prev = async (f: string) => (await cgdp.csv('/inventory/import/preview', f)).body;
  const exported = async (path: string): Promise<string[][]> => { const j = await cgdp.post(path); return parseCsv(decodeText([...h.files.entries()].find(([x]) => x.endsWith(j.body.id as string))![1])); };
  it('a célula com vários valores mantém posição, vazio, ponto e vírgula e aspas', () => { const l = ['Contrato 1; anexo "B"', '', 'Contrato 1; anexo "B"', 'Linha 1\nlinha 2', 'com, vírgula']; expect(splitCells(joinCells(l))).toEqual(l); expect(joinCells(['', ''])).toBe(''); });
  it('o arquivo exportado volta sem nenhuma mudança, e a mudança é gravada', async () => {
    const id = await make([usa, eu], [{ country: { id: usa }, mechanism: 'STANDARD_CLAUSES', contractRef: 'Contrato 9; pasta "Jurídico"' }, { country: { id: eu }, mechanism: 'OTHER', explanation: 'Obrigação legal; prevista em norma.' }], { name: 'Ida e volta' });
    const [head, ...rows] = await exported(`/inventory/activities/${id}/export/csv`), at = (c: string) => head!.indexOf(c), same = await prev(toCsv([head!, ...rows])); expect(same).toMatchObject({ unchanged: 1, errors: [], updated: 0 });
    expect(rows[0]![at(T[0])]).toBe('País X; Bloco Y'); expect(rows[0]![at(T[1])]).toBe('Cláusulas-padrão da ANPD; Outra hipótese da LGPD, art. 33');
    rows[0]![at(T[1])] = 'Consentimento específico do titular; País reconhecido pela ANPD'; const f = toCsv([head!, ...rows]), p = await prev(f); expect(p).toMatchObject({ updated: 1, errors: [] });
    expect((await cgdp.csv(`/inventory/import/confirm?digest=${p.digest}`, f)).body.imported).toBe(1); expect((await get(id)).transfers.map((t: { mechanism: string }) => t.mechanism)).toEqual(['CONSENT', 'RECOGNIZED']);
  });
  it('a prévia recusa o que a tela recusa', async () => {
    const row = (Atividade: string, Localização: string, ...t: string[]) => ({ ...base, Atividade, Localização, ...Object.fromEntries(t.map((v, i) => [T[i], v])) });
    const p = await prev(file(row('Sem garantia', 'País X'), row('Sem contrato', 'País X', 'País X', 'Cláusulas-padrão da ANPD'), row('Não reconhecido', 'País X', 'País X', 'País reconhecido pela ANPD'), row('Fora da lista', 'País X', 'Bloco Y', 'Ainda não sei'), row('Brasil', 'Brasil', 'Brasil', 'Ainda não sei'),
      row('Desalinhado', 'País X; Bloco Y', 'País X; Bloco Y', 'Ainda não sei'), row('Inventada', 'País X', 'País X', 'Qualquer'), row('Com CPF', 'País X', 'País X', 'Ainda não sei', '123.456.789-09'), row('Sem país', 'País X', '', 'Ainda não sei'), row('Certa', 'Brasil; País X', 'País X', 'Ainda não sei')));
    expect(p.errors.map((e: { code: string; field: string }) => `${e.field} ${e.code}`)).toEqual([`${T[1]} REQUIRED`, `${T[2]} REQUIRED`, `${T[1]} NOT_RECOGNIZED`, `${T[0]} TRANSFER_COUNTRY`, `${T[0]} TRANSFER_COUNTRY`, `${T[1]} TRANSFER_ORDER`, `${T[1]} INVALID`, `${T[2]} HOLDER_DATA`, `${T[0]} REQUIRED`]); expect(p.created).toBe(1);
  });
  it('a atividade antiga sem garantia importa sem erro enquanto não mudar', async () => {
    const id = await old(), [head, row] = await exported(`/inventory/activities/${id}/export/csv`); expect(await prev(toCsv([head!, row!]))).toMatchObject({ unchanged: 1, errors: [] });
    row![head!.indexOf('Descrição')] = 'Outra descrição'; expect((await prev(toCsv([head!, row!]))).errors).toMatchObject([{ code: 'REQUIRED', field: T[1] }]);
  });
  it('a consulta por país mostra a garantia e o contrato, só do alcance da pessoa', async () => {
    const id = await make([usa, eu], [{ country: { id: usa }, mechanism: 'STANDARD_CLAUSES', contractRef: 'Contrato 55' }, { country: { id: eu }, mechanism: 'RECOGNIZED' }]), at = async (q: string, c = cgdp) => (await c.get(`/lookup?dimension=locations${q}&size=100`)).body, find = (r: { rows: { id: number }[] }) => r.rows.find((x) => x.id === id);
    expect(find(await at(`&itemId=${usa}`))).toMatchObject({ cells: { transferMechanism: ['Cláusulas-padrão da ANPD'], transferContract: ['Contrato 55'] } }); expect(find(await at(''))).toMatchObject({ cells: { transferMechanism: ['País X: Cláusulas-padrão da ANPD', 'Bloco Y: País reconhecido pela ANPD'], transferContract: ['País X: Contrato 55'] } });
    expect((await at('', b)).total).toBe(0); const [head, ...rows] = await exported(`/lookup/export/csv?dimension=locations&itemId=${usa}`); expect(head).toContain('Onde está o contrato ou documento'); expect(rows.some((r) => r.includes('Contrato 55'))).toBe(true);
  });
  it('a cópia completa restaura as garantias', async () => {
    const before = await h.c.activityTransfer.count(), j = await admin.post('/admin/backup/export/full'), f = [...h.files.entries()].find(([x]) => x.endsWith(j.body.id as string))![1]; await h.c.activityTransfer.deleteMany();
    expect((await admin.raw('/admin/backup/restore?confirmation=RESTAURAR', f)).status).toBe(200); expect(await h.c.activityTransfer.count()).toBe(before); expect(await h.c.optionItem.findUnique({ where: { id: eu } })).toMatchObject({ recognition: RULE, recognizedOn: new Date('2026-01-26') });
  });
});

describe('DPIA ligado', () => {
  it('nasce com a transferência, acusa a mudança e acompanha a atividade até o envio', async () => {
    const id = await make([usa], [{ country: { id: usa }, mechanism: 'UNKNOWN' }], { dpiaNeed: 'REQUIRED', name: 'Com DPIA' }), act = await get(id), dpiaId = act.dpia.id as number, d = async () => (await cgdp.get(`/dpias/${dpiaId}`)).body;
    expect(await d()).toMatchObject({ internationalTransfer: true, changed: [], transfers: [{ country: 'País X', mechanism: 'UNKNOWN', contractRef: '', explanation: '' }] });
    const edit = async (r: Omit<Row, 'country'>) => { const now = await get(id); expect((await cgdp.put(`/inventory/activities/${id}`, { ...body([usa], [{ country: { id: usa }, ...r }], { name: now.name, dpiaNeed: 'REQUIRED' }), process: { id: now.processId }, version: now.version })).status).toBe(200); };
    await edit({ mechanism: 'STANDARD_CLAUSES', contractRef: 'Contrato 1' }); expect((await d()).changed).toEqual(['transfers']); expect((await cgdp.post(`/dpias/${dpiaId}/refresh`, { version: (await d()).version })).status).toBeLessThan(300); expect(await d()).toMatchObject({ changed: [], transfers: [{ contractRef: 'Contrato 1' }] });
    await edit({ mechanism: 'CONSENT' }); expect((await cgdp.put(`/dpias/${dpiaId}`, k.dpia({ version: (await d()).version, internationalTransfer: true }))).status).toBe(200); expect(await d()).toMatchObject({ status: 'PENDING', transfers: [{ mechanism: 'CONSENT' }] });
    await edit({ mechanism: 'UNKNOWN' }); const sent = await d(); expect(sent.transfers).toMatchObject([{ mechanism: 'CONSENT' }]); expect(sent.changed).toContain('transfers');
  });
});

it('nome e ajuda do bloco mudam pela Administração, mas o campo não some', async () => {
  const fields = async () => (await admin.get('/admin/fields/inventory')).body.fields as { key: string; version: number }[], keys = (await fields()).map((f) => f.key); expect(keys).toEqual(expect.arrayContaining(['transfers', 'transferCountry', 'transferMechanism', 'transferContract', 'mechanism.UNKNOWN']));
  const put = (o: Record<string, unknown>) => admin.put('/admin/fields/inventory/mechanism.OTHER', { label: '', help: 'Texto do Jurídico', visible: true, required: false, version: 0, ...o }); expect((await put({ visible: false })).body.code).toBe('FIELD_LOCKED'); expect((await put({})).status).toBe(204);
  expect((await cgdp.get('/inventory/form')).body.config.fields['mechanism.OTHER'].help).toBe('Texto do Jurídico');
});
