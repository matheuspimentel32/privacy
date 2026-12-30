import { inflateSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { sha256 } from '../src/core/crypto.js';
import { type Client, createHarness, dep, type Harness, kit } from './harness.js';

let h: Harness, k: Awaited<ReturnType<typeof kit>>, cgdp: Client, dpo: Client, a: Client, b: Client, auditor: Client, risk: Client, owner: Client, admin: Client;
beforeAll(async () => {
  h = await createHarness(); k = await kit(h);
  [cgdp, dpo, a, b, auditor, risk, owner, admin] = await Promise.all([h.login('cgdp'), h.login('encarregado', { reauth: true }), h.login('colaborador-a'), h.login('colaborador-b'), h.login('auditoria'), h.login('riscos', { reauth: true }), h.login('gestor-a', { reauth: true }), h.login('admin')]) as [Client, Client, Client, Client, Client, Client, Client, Client];
});
afterAll(() => h.close());
/** Texto das páginas. O pdfkit comprime cada página e escreve as letras em hexadecimal. */
function pages(pdf: Buffer): string[] {
  const out: string[] = []; let at = 0;
  for (;;) {
    const s = pdf.indexOf('stream\n', at); if (s < 0) break; const e = pdf.indexOf('\nendstream', s); at = e + 10; let body: string; try { body = inflateSync(pdf.subarray(s + 7, e)).toString('latin1'); } catch { continue; }
    if (body.includes('TJ')) out.push([...body.matchAll(/\[([^\]]*)\] TJ/g)].map((m) => [...m[1]!.matchAll(/<([0-9a-f]+)>/g)].map((x) => Buffer.from(x[1]!, 'hex').toString('latin1')).join('')).join('\n'));
  }
  return out;
}
const flat = (s: string) => s.replace(/\s+/g, ' ');
async function generate(c: Client, path: string, locale = 'pt-BR') {
  const r = await c.post(path, { locale }); expect(r.status, r.text).toBe(200); const s = (await c.get(`/exports/${r.body.id}`)).body; expect(s.status).toBe('READY');
  const file = (await c.get(`/exports/${r.body.id}/file`).buffer(true).parse((res, done) => { const p: Buffer[] = []; res.on('data', (x: Buffer) => p.push(x)); res.on('end', () => done(null, Buffer.concat(p))); })).body as Buffer, p = pages(file); return { file, code: s.sha256 as string, pages: p, text: flat(p.join('\n')) };
}
const check = (c: Client, body: Buffer, type = 'application/pdf') => request(h.http).post('/api/dossiers/check').set('Cookie', c.cookie).set('X-CSRF-Token', c.csrf).set('Content-Type', type).send(body);
let n = 0; const make = async (o: Record<string, unknown> = {}): Promise<number> => { const r = await cgdp.post('/inventory/activities', k.activity(await dep(h, 'A'), { name: `Dossiê ${++n}`, ...o })); expect(r.status, r.text).toBe(201); return r.body.id as number; };
const version = async (id: number) => (await dpo.get(`/dpias/${id}`)).body.version as number;
/** DPIA de risco alto, aprovado, analisado e aceito, por quatro pessoas. */
async function accepted(): Promise<{ id: number; activityId: number }> {
  const activityId = await make(), id = (await cgdp.post('/dpias', { activityId })).body.id as number;
  expect((await cgdp.put(`/dpias/${id}`, k.dpia({ version: await version(id), residual: { p: 4, i: 4 } }, { controls: [] }))).status).toBe(200);
  const d = await dpo.post(`/dpias/${id}/decision`, { action: 'approve', opinion: 'Parecer do Encarregado sobre o caso.', version: await version(id) }); expect(d.status, d.text).toBe(200);
  const g = await risk.post(`/dpias/${id}/risk-analysis`, { action: 'favorable', opinion: 'Parecer de GRC sobre este risco.', conditions: 'Rever o contrato em junho.', version: await version(id) }); expect(g.status, g.text).toBe(200);
  const limit = (await owner.get(`/dpias/${id}`)).body.acceptance.limit as string, x = await owner.post(`/dpias/${id}/risk-acceptance`, { action: 'accept', opinion: 'Aceito o risco pelo departamento.', reassessOn: limit, version: await version(id) }); expect(x.status, x.text).toBe(200);
  return { id, activityId };
}

describe('conteúdo', () => {
  it('com DPIA aprovado e risco aceito, um único PDF traz as oito partes, com número, data e página em todas', async () => {
    const { id, activityId } = await accepted(), d = await generate(dpo, `/inventory/activities/${activityId}/dossier`);
    let last = -1; for (const p of ['Situação dos registros na data de emissão.', '2. Resumo', '3. Atividade do inventário', '4. DPIA', '5. Decisões', '6. Revisões do inventário', '7. Histórico', '8. Integridade']) { const at = d.text.indexOf(p); expect(at, p).toBeGreaterThan(last); last = at; }
    const number = /DOS-\d{4}-\d{6}/.exec(d.text)![0]; d.pages.forEach((p, i) => { expect(p).toContain(number); expect(p).toMatch(/Emitido em \d\d\/\d\d\/\d{4}/); expect(p).toContain(`Página ${i + 1} de ${d.pages.length}`); });
    for (const x of ['Parecer do Encarregado sobre o caso.', 'Parecer de GRC sobre este risco.', 'Rever o contrato em junho.', 'Aceito o risco pelo departamento.', 'Risco aceito, com reavaliação em', 'Trilha íntegra', `DPIA nº ${id}, versão 1`, 'Encarregado', 'Riscos (GRC)', 'Responsável pelo risco']) expect(d.text, x).toContain(x);
    // O resumo cabe em uma página: a seguinte já é a parte 3.
    const at = d.pages.findIndex((p) => p.includes('2. Resumo')); expect(d.pages[at + 1]).toContain('3. Atividade do inventário');
    expect(d.text).not.toContain(d.code); expect(d.file.toString('latin1')).not.toContain(d.code);
  });
  it('sem DPIA, explica e mostra o motivo; com pendência, mostra a pendência', async () => {
    const none = await generate(cgdp, `/inventory/activities/${await make({ dpiaNeed: 'NOT_REQUIRED' })}/dossier`); expect(none.text).toContain('Esta atividade não tem DPIA.'); expect(none.text).toContain('Motivo registrado Não requer'); expect(none.text).toContain('Atividade: Pendente de revisão');
    const id = await k.sent(cgdp), wait = await generate(cgdp, `/dpias/${id}/dossier`); expect(wait.text).toContain('DPIA: Pendente de aprovação'); expect(wait.text).toContain('Pendência: DPIA: Pendente de aprovação'); expect(wait.text).toContain('Nenhuma decisão registrada.'); expect(wait.text).toContain('Ainda não definida: depende da aprovação do DPIA'); expect(wait.text).not.toContain('não exige aceite');
  });
  it('lista as versões do DPIA e o que mudou; o rascunho cancelado também aparece', async () => {
    const { id, activityId } = await accepted(), r = await cgdp.put(`/dpias/${id}`, k.dpia({ version: await version(id), justification: 'Justificativa da segunda versão, mais longa.' })); expect(r.status, r.text).toBe(200);
    const d = await generate(cgdp, `/inventory/activities/${activityId}/dossier`); expect(d.text).toContain('O que mudou em relação à anterior'); expect(d.text).toMatch(/Primeira versão[\s\S]*mais longa/); expect(d.text).toContain('Aceito o risco pelo departamento.');
    const x = await make({ dpiaNeed: 'REQUIRED' }), v = (await cgdp.get(`/inventory/activities/${x}`)).body; expect((await cgdp.put(`/inventory/activities/${x}`, { ...k.activity(await dep(h, 'A'), { name: v.name, dpiaNeed: 'NOT_REQUIRED', dpiaCancelReason: 'Motivo do cancelamento do rascunho.' }), process: { id: v.processId }, version: v.version })).status).toBe(200);
    expect((await generate(cgdp, `/inventory/activities/${x}/dossier`)).text).toContain('Motivo do cancelamento do rascunho.');
  });
  it('não traz titular, e-mail nem endereço IP, mesmo escritos em texto livre', async () => {
    await dpo.post('/requests', k.request({ holderName: 'Fulana Titular Inventada', holderEmail: 'fulana@titular.example' }));
    const activityId = await make({ description: 'Falar com alguem@fora.example ou 123.456.789-09.' }), d = await generate(dpo, `/inventory/activities/${activityId}/dossier`);
    expect(d.text).not.toMatch(/Fulana|titular\.example|fora\.example|123\.456|127\.0\.0\.1|@example\.com|::ffff/); expect(d.text).toContain('Falar com [e-mail] ou [CPF].');
  });
  it('sai no idioma escolhido', async () => { const d = await generate(cgdp, `/inventory/activities/${await make()}/dossier`, 'en-US'); expect(d.text).toContain('Status of the records on the issue date.'); expect(d.text).toContain('8. Integrity'); expect(d.text).not.toContain('Página'); expect((await cgdp.post(`/inventory/activities/1/dossier`, { locale: 'fr' })).status).toBe(422); });
  it('texto longo passa de página sem corte', async () => { const words = Array.from({ length: 45 }, (_, i) => `palavra${i}`).join(' '), id = (await cgdp.post('/dpias', { activityId: await make() })).body.id as number;
    for (let i = 0; i < 9; i++) { expect((await cgdp.put(`/dpias/${id}`, k.dpia({ version: await version(id), justification: `${words} envio${i}` }))).status).toBe(200); expect((await dpo.post(`/dpias/${id}/decision`, { action: 'return', opinion: `${words} volta${i}`, version: await version(id) })).status).toBe(200); }
    const d = await generate(cgdp, `/dpias/${id}/dossier`); for (let i = 0; i < 9; i++) expect(d.text).toContain(`palavra44 volta${i}`); });
});

describe('acesso', () => {
  it('auditor gera; colaborador sem "Exportar" não, nem chamando o servidor', async () => {
    const activityId = await make(); expect((await generate(auditor, `/inventory/activities/${activityId}/dossier`)).text).toContain('8. Integridade'); expect((await auditor.get(`/inventory/activities/${activityId}`)).body.can.dossier).toBe(true);
    const id = (await cgdp.post('/dpias', { activityId })).body.id; await h.c.role.updateMany({ where: { key: 'staff' }, data: { export: false } });
    try { expect((await a.get(`/inventory/activities/${activityId}`)).body.can.dossier).toBe(false); for (const u of [`/inventory/activities/${activityId}/dossier`, `/dpias/${id}/dossier`]) expect((await a.post(u, { locale: 'pt-BR' })).status).toBe(404); } finally { await h.c.role.updateMany({ where: { key: 'staff' }, data: { export: false } }); }
  });
  it('vale o limite por departamento, e o arquivo é só de quem pediu', async () => {
    const activityId = await make(); await h.c.role.updateMany({ where: { key: 'staff' }, data: { export: true } });
    try { expect((await b.post(`/inventory/activities/${activityId}/dossier`, { locale: 'pt-BR' })).status).toBe(404); } finally { await h.c.role.updateMany({ where: { key: 'staff' }, data: { export: false } }); }
    const r = await cgdp.post(`/inventory/activities/${activityId}/dossier`, { locale: 'pt-BR' }); for (const u of ['', '/file']) expect((await dpo.get(`/exports/${r.body.id}${u}`)).status).toBe(404);
  });
  it('quem vê os DPIAs de todos, mas o inventário só do seu departamento, não gera o de outro', async () => {
    const activityId = await make(), id = (await cgdp.post('/dpias', { activityId })).body.id as number, both = await h.login('colaborador-b'), role = await h.c.role.findFirstOrThrow({ where: { key: 'auditor' }, include: { groups: true } }), at = { roleId_module: { roleId: role.id, module: 'inventory' } };
    const mine = await h.c.session.findFirstOrThrow({ where: { userId: both.userId! }, orderBy: { createdAt: 'desc' } }); await h.c.session.update({ where: { id: mine.id }, data: { groups: [...mine.groups, role.groups[0]!.objectId] } }); await h.c.rolePermission.update({ where: at, data: { level: 0 } });
    try { expect((await both.get(`/dpias/${id}`)).status).toBe(200); expect((await both.get(`/inventory/activities/${activityId}`)).status).toBe(404); expect((await both.get(`/dpias/${id}`)).body.can.dossier).toBe(false); for (const u of [`/inventory/activities/${activityId}/dossier`, `/dpias/${id}/dossier`]) expect((await both.post(u, { locale: 'pt-BR' })).status).toBe(404); } finally { await h.c.rolePermission.update({ where: at, data: { level: 1 } }); }
  });
  it('quem não vê DPIA não gera: o dossiê traria o que a pessoa não pode ver', async () => {
    const activityId = await make(), role = await h.c.role.findFirstOrThrow({ where: { key: 'auditor' } }), at = { roleId_module: { roleId: role.id, module: 'dpia' } }; await h.c.rolePermission.update({ where: at, data: { level: 0 } });
    try { expect((await auditor.post(`/inventory/activities/${activityId}/dossier`, { locale: 'pt-BR' })).status).toBe(404); } finally { await h.c.rolePermission.update({ where: at, data: { level: 1 } }); }
  });
});

describe('conferência', () => {
  it('o original é idêntico; mudar um único caractere acusa "alterado"; nada é guardado', async () => {
    const activityId = await make(), d = await generate(cgdp, `/inventory/activities/${activityId}/dossier`); expect(d.code).toBe(sha256(d.file)); const files = h.files.size;
    expect((await check(auditor, d.file)).body).toMatchObject({ ok: true, number: /DOS-\d{4}-\d{6}/.exec(d.text)![0] });
    for (const at of [20, Math.floor(d.file.length / 2), d.file.length - 2]) { const x = Buffer.from(d.file); x[at] = x[at]! ^ 1; expect((await check(cgdp, x)).body).toEqual({ ok: false, number: null, at: null, by: null }); }
    expect((await check(cgdp, Buffer.concat([d.file, Buffer.from(' ')]))).body.ok).toBe(false); expect(h.files.size).toBe(files);
    const [g] = await h.c.auditEvent.findMany({ where: { action: 'dossier_generated' }, orderBy: { id: 'desc' }, take: 1 }); expect(g).toMatchObject({ entityId: String(activityId), actorUserId: cgdp.userId, after: { sha256: d.code } });
    expect(await h.c.dossier.findUnique({ where: { sha256: d.code } })).toEqual({ id: expect.any(Number), sha256: d.code, createdBy: cgdp.userId, createdAt: expect.any(Date) });
  });
  it('recusa o que não é PDF e quem não tem acesso', async () => { for (const [x, type] of [[Buffer.from('texto'), 'application/pdf'], [Buffer.from('%PDF-1.3'), 'application/octet-stream']] as const) expect((await check(cgdp, x, type)).body.code).toBe('DOSSIER_FILE'); const role = await h.c.role.findFirstOrThrow({ where: { key: 'staff' } }), at = { roleId_module: { roleId: role.id, module: 'inventory' } }; await h.c.rolePermission.update({ where: at, data: { level: 0 } }); try { expect((await check(a, Buffer.from('%PDF-1.3'))).status).toBe(404); } finally { await h.c.rolePermission.update({ where: at, data: { level: 2 } }); } expect((await request(h.http).post('/api/dossiers/check').set('Content-Type', 'application/pdf').send(Buffer.from('%PDF-'))).status).toBe(401); });
  it('com a trilha adulterada, gera com aviso na capa e avisa o administrador', async () => {
    const activityId = await make(); await h.owner.query('ALTER TABLE audit_event DISABLE TRIGGER USER'); await h.owner.query("UPDATE audit_event SET action = 'logout' WHERE id = (SELECT max(id) - 1 FROM audit_event)"); await h.owner.query('ALTER TABLE audit_event ENABLE TRIGGER USER');
    const d = await generate(cgdp, `/inventory/activities/${activityId}/dossier`); expect(d.pages[0]).toContain('ATENÇÃO'); expect(d.text).toContain('a trilha tem divergência a partir do evento'); expect((await admin.get('/notifications')).body.some((x: { type: string }) => x.type === 'auditChain')).toBe(true);
  });
});
