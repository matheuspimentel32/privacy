import { generateKeyPairSync, constants, verify } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, businessDaysBetween, fromDay, MAIL_TYPES, today } from '@csd/shared';
import { loadEnv } from '../src/core/env.js';
import { assertion, MailError, type Outgoing, readCredential, sendGraph } from '../src/mail/graph.js';
import { MailService, RETRY_MINUTES } from '../src/mail/mail.service.js';
import { type Client, createHarness, dep, type Harness, kit } from './harness.js';

const TENANT = '20000000-0000-4000-8000-000000000001', APP = '20000000-0000-4000-8000-000000000002', SENDER = 'avisos@example.com';
/** Certificado fictício, criado na hora e apagado em seguida. */
function pem(days = 60): string {
  const dir = mkdtempSync(join(tmpdir(), 'csd-mail-'));
  try { execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', String(days), '-subj', '/CN=teste', '-keyout', join(dir, 'k'), '-out', join(dir, 'c')], { stdio: 'ignore' }); return Buffer.from(readFileSync(join(dir, 'k'), 'utf8') + readFileSync(join(dir, 'c'), 'utf8')).toString('base64'); } finally { rmSync(dir, { recursive: true, force: true }); }
}
const CERT = pem(20);
let h: Harness, k: Awaited<ReturnType<typeof kit>>, mail: MailService, cgdp: Client, dpo: Client, a: Client, admin: Client, risk: Client, owner: Client, sent: Outgoing[] = [], fail: (() => Promise<void>) | null = null;
const MORNING = (d = today()) => new Date(`${d}T12:00:00Z`), NIGHT = () => new Date(`${today()}T06:00:00Z`);
beforeAll(async () => {
  h = await createHarness({ MAIL_MODE: 'graph', MAIL_CERTIFICATE: CERT }); k = await kit(h); mail = h.service(MailService);
  mail.deliver = async (m) => { if (fail) await fail(); sent.push(m); };
  [cgdp, dpo, a, admin, risk, owner] = await Promise.all([h.login('cgdp'), h.login('encarregado'), h.login('colaborador-a'), h.login('admin', { reauth: true }), h.login('riscos', { reauth: true }), h.login('gestor-a', { reauth: true })]) as [Client, Client, Client, Client, Client, Client];
});
beforeEach(async () => { sent = []; fail = null; await h.c.mailItem.deleteMany(); await h.c.mailMessage.deleteMany(); await h.c.dpiaDecision.deleteMany().catch(() => undefined); await set(); });
afterAll(() => h.close());
const input = (o: Record<string, unknown> = {}) => ({ sender: SENDER, tenantId: TENANT, clientId: APP, domains: ['example.com'], types: [...MAIL_TYPES], ...o });
const set = (o: Record<string, unknown> = {}) => h.c.mailConfig.upsert({ where: { id: 1 }, create: { ...input(o), updatedAt: new Date() }, update: { ...input(o), digestDay: null, scannedAt: null, updatedAt: new Date() } });
/** Volta o relógio da fila: a próxima tentativa já pode sair. */
const due = () => h.c.mailMessage.updateMany({ where: { status: 'QUEUED' }, data: { nextTryAt: new Date(0) } });
const to = (c: Client) => h.c.appUser.findUniqueOrThrow({ where: { id: c.userId! } }).then((u) => u.email!), got = async (c: Client) => { const e = await to(c); return sent.filter((m) => m.to === e); };
const HOLDER = 'Pessoa Titular Inventada', request = async (left: number): Promise<number> => { const r = await dpo.post('/requests', k.request({ holderName: HOLDER, holderEmail: 'titular@fora.example', description: 'Pedido reservado' })); expect(r.status, r.text).toBe(201); await h.c.subjectRequest.update({ where: { id: r.body.id }, data: { dueDate: fromDay(addDays(today(), left)) } }); return r.body.id as number; };
const clear = async () => { await h.c.subjectRequest.updateMany({ data: { status: 'CLOSED' } }); await h.c.dpia.updateMany({ where: { status: { notIn: ['DRAFT', 'CANCELED'] } }, data: { status: 'APPROVED' } }); await h.c.dpia.updateMany({ where: { status: 'DRAFT' }, data: { status: 'CANCELED' } }); };

describe('solicitação de titular', () => {
  beforeEach(clear);
  it('a que vence em 3 dias gera um e-mail, sem nome, e-mail nem pedido do titular, só para quem edita', async () => {
    const id = await request(3); await mail.run(MORNING()); expect(await got(dpo)).toHaveLength(1); expect(sent.every((m) => m.sender === SENDER)).toBe(true);
    const m = (await got(dpo))[0]!; expect(m.body).toContain(`/titulares/${id}`); expect(m.body).toMatch(/Prazo: \d\d\/\d\d\/\d{4}/); expect(JSON.stringify(sent)).not.toMatch(/Inventada|titular@fora|reservado/);
    // O CGDP vê a solicitação, mas não a edita.
    for (const c of [a, risk, cgdp]) expect(await got(c)).toEqual([]);
  });
  it('reiniciar ou rodar de novo não repete; vencida, sai uma vez por dia', async () => {
    await request(-2); await mail.run(MORNING()); const n = sent.length; expect(n).toBeGreaterThan(0);
    await h.c.mailConfig.update({ where: { id: 1 }, data: { digestDay: null, scannedAt: null } }); await Promise.all([mail.run(MORNING()), mail.run(MORNING())]); expect(sent).toHaveLength(n);
    // No dia seguinte, a chave muda. Aqui, a de hoje passa a ser a de ontem.
    for (const i of await h.c.mailItem.findMany()) await h.c.mailItem.update({ where: { userId_key: { userId: i.userId, key: i.key } }, data: { key: i.key.replace(today(), addDays(today(), -1)) } });
    await h.c.mailConfig.update({ where: { id: 1 }, data: { digestDay: null } }); await mail.run(MORNING()); expect(sent).toHaveLength(n * 2);
  });
  it('os lembretes da mesma pessoa vão em um só e-mail, depois das 8 horas', async () => {
    await request(1); await request(0); await request(-1); await mail.run(NIGHT()); expect(sent).toEqual([]);
    await mail.run(MORNING()); const [m, ...rest] = await got(dpo); expect(rest).toEqual([]); expect(m!.subject).toContain('3 avisos'); expect(m!.body.match(/\/titulares\//g)).toHaveLength(3);
  });
  it('resolvida antes do envio, não gera e-mail', async () => {
    await request(1); fail = () => Promise.reject(new MailError('CONNECT')); await mail.run(MORNING()); fail = null; await clear(); await due(); await mail.flush(); expect(sent).toEqual([]); expect(await h.c.mailMessage.findMany({ where: { status: { not: 'CANCELED' } } })).toEqual([]);
  });
});

describe('quem recebe', () => {
  beforeEach(clear);
  it('pessoa desativada não recebe, nem com a mensagem já na fila', async () => {
    await request(1); fail = () => Promise.reject(new MailError('TIMEOUT')); await mail.run(MORNING()); fail = null; expect(await h.c.mailMessage.count({ where: { status: 'QUEUED' } })).toBeGreaterThan(0);
    await h.c.appUser.update({ where: { id: dpo.userId! }, data: { active: false } });
    try { await due(); await mail.flush(); expect(await got(dpo)).toEqual([]); await h.c.mailItem.deleteMany(); await set(); await mail.run(MORNING()); expect(await got(dpo)).toEqual([]); } finally { await h.c.appUser.update({ where: { id: dpo.userId! }, data: { active: true } }); }
  });
  it('fora dos domínios autorizados é recusado e registrado, também em subdomínio e nome parecido', async () => {
    const mine = await to(dpo); await request(1);
    try { for (const email of ['x@outro.example', 'x@a.example.com', 'x@example.com.br', 'x@example.com@mal.example']) {
      await h.c.appUser.update({ where: { id: dpo.userId! }, data: { email } }); await h.c.mailItem.deleteMany(); await h.c.mailMessage.deleteMany(); await set(); await mail.run(MORNING());
      expect(sent.map((m) => m.to)).not.toContain(email); expect(await h.c.mailMessage.findFirst({ where: { userId: dpo.userId! } })).toMatchObject({ status: 'REFUSED', error: 'DOMAIN' });
    } } finally { await h.c.appUser.update({ where: { id: dpo.userId! }, data: { email: mine } }); }
    expect(await h.c.auditEvent.findFirst({ where: { action: 'mail_refused' } })).toMatchObject({ entityId: String(dpo.userId), reason: 'DOMAIN', result: 'denied' });
  });
  it('aviso desligado e envio sem domínio não geram nada', async () => {
    await request(1); await set({ types: ['returned'] }); await mail.run(MORNING()); await set({ domains: [] }); await mail.run(MORNING()); expect(sent).toEqual([]); expect(await h.c.mailMessage.count()).toBe(0);
  });
});

describe('DPIA e inventário', () => {
  beforeEach(clear);
  const stage = async (id: number) => (await h.c.dpia.findUniqueOrThrow({ where: { id } })).status;
  it('cada etapa avisa na hora só quem decide, e o lembrete sai a cada 3 dias úteis', async () => {
    const id = await k.sent(cgdp, {}, {}, 'A'); await mail.run(NIGHT()); expect(await got(dpo)).toHaveLength(1); expect((await got(dpo))[0]).toMatchObject({ subject: 'CSD Privacy: DPIA aguardando aprovação' }); expect((await got(dpo))[0]!.body).toContain(`DPIA nº ${id}`); expect((await got(dpo))[0]!.body).not.toMatch(/atividade d/i); for (const c of [cgdp, a, admin, owner]) expect(await got(c)).toEqual([]);
    const back = (days: number) => h.c.dpiaDecision.updateMany({ where: { dpiaId: id }, data: { createdAt: new Date(Date.now() - days * 86_400_000) } }), n = async () => (await got(dpo)).length;
    sent = []; await h.c.mailItem.deleteMany(); let day = 0; while (businessDaysBetween(addDays(today(), -day), today()) < 3) day++;
    await back(day); await mail.run(NIGHT()); expect(await n()).toBe(0); await mail.run(MORNING()); expect(await n()).toBe(1); expect(await stage(id)).toBe('PENDING');
  });
  it('risco: análise para GRC, aceite para o departamento dono', async () => {
    const id = await k.sent(cgdp, { residual: { p: 4, i: 4 } }, {}, 'A'); await h.c.dpia.update({ where: { id }, data: { status: 'RISK_ANALYSIS' } }); await mail.run(NIGHT()); expect((await got(risk))[0]!.subject).toContain('análise de riscos'); expect(await got(owner)).toEqual([]);
    sent = []; await h.c.dpia.update({ where: { id }, data: { status: 'RISK_ACCEPTANCE' } }); const other = await h.login('gestor-b'); await h.c.mailConfig.update({ where: { id: 1 }, data: { scannedAt: null } }); await mail.run(NIGHT()); expect((await got(owner))[0]!.subject).toContain('aceite do risco'); expect(await got(other)).toEqual([]); expect(await got(risk)).toEqual([]);
  });
  it('devolução avisa na hora quem enviou; rascunho parado avisa quem criou, após 15 dias', async () => {
    const r = await a.post('/inventory/activities', k.activity(await dep(h, 'A'), { name: 'Devolvida por e-mail' })), v = (await cgdp.get(`/inventory/activities/${r.body.id}`)).body.version; expect((await cgdp.post(`/inventory/activities/${r.body.id}/review`, { action: 'return', note: 'Rever', version: v })).status).toBe(200);
    await mail.run(NIGHT()); expect(await got(a)).toHaveLength(1); expect((await got(a))[0]!.body).toContain(`Atividade nº ${r.body.id}`); expect((await got(a))[0]!.body).not.toMatch(/devolvida por e-mail/i); expect(await got(cgdp)).toEqual([]);
    const { id } = await k.draft(cgdp); const old = (d: number) => h.owner.query(`UPDATE dpia SET updated_at = now() - interval '${d} days' WHERE id = ${id}`), again = () => h.c.mailConfig.update({ where: { id: 1 }, data: { digestDay: null } });
    sent = []; await old(14); await mail.run(MORNING()); expect((await got(cgdp)).filter((m) => m.body.includes(`/dpias/${id}`))).toEqual([]); await old(15); await again(); await mail.run(MORNING()); expect((await got(cgdp)).filter((m) => m.body.includes(`/dpias/${id}`))).toHaveLength(1);
  });
  it('dias úteis: de segunda a sexta', () => { expect(businessDaysBetween('2026-12-25', '2026-12-28')).toBe(1); expect(businessDaysBetween('2026-12-28', '2026-12-31')).toBe(3); expect(businessDaysBetween('2026-12-26', '2026-12-27')).toBe(0); });
});

describe('falha no envio', () => {
  beforeEach(clear);
  it('com a Microsoft fora do ar, o sistema segue, tenta de novo com espera crescente e no fim avisa o administrador', async () => {
    const id = await request(1); fail = () => Promise.reject(new MailError('CONNECT')); await mail.run(MORNING()); expect((await dpo.get(`/requests/${id}`)).status).toBe(200);
    const row = () => h.c.mailMessage.findFirstOrThrow({ where: { userId: dpo.userId! } }), waits: number[] = [];
    for (let i = 0; i < RETRY_MINUTES.length; i++) { const m = await row(); expect(m).toMatchObject({ status: 'QUEUED', attempts: i + 1, error: 'CONNECT' }); waits.push(Math.round((m.nextTryAt.getTime() - Date.now()) / 60_000)); await mail.flush(); expect((await row()).attempts).toBe(i + 1); await due(); await mail.flush(); }
    expect(waits).toEqual(RETRY_MINUTES); expect(await row()).toMatchObject({ status: 'FAILED', attempts: 6 }); await due(); await mail.flush(); expect((await row()).attempts).toBe(6);
    const told = async (c: Client) => (await c.get('/notifications')).body.some((n: { type: string }) => n.type === 'mailFailed'); expect(await Promise.all([admin, cgdp].map(told))).toEqual([true, false]);
    const e = await h.c.auditEvent.findFirstOrThrow({ where: { action: 'mail_failed' }, orderBy: { id: 'desc' } }); expect(e).toMatchObject({ entityId: String(dpo.userId), reason: 'CONNECT', after: { types: ['requestDue'], attempts: 6 } });
  });
  it('envio interrompido por queda não é repetido e aparece como falha', async () => {
    await request(1); fail = () => Promise.reject(new MailError('CONNECT')); await mail.run(MORNING()); fail = null; await h.c.mailMessage.updateMany({ data: { status: 'SENDING', nextTryAt: new Date(0) } }); await mail.flush(); expect(sent).toEqual([]); expect(await h.c.mailMessage.findFirst()).toMatchObject({ status: 'FAILED', error: 'INTERRUPTED' });
  });
  it('dois servidores não enviam a mesma mensagem', async () => {
    await request(1); fail = () => Promise.reject(new MailError('CONNECT')); await mail.run(MORNING()); fail = () => new Promise((r) => { setTimeout(r, 50); }); await due(); const n = await h.c.mailMessage.count({ where: { status: 'QUEUED' } }); await Promise.all([mail.flush(), mail.flush(), mail.flush()]); expect(sent).toHaveLength(n);
  });
  it('a trilha não guarda endereço nem texto', async () => { await request(1); await mail.run(MORNING()); const l = await h.c.auditEvent.findMany({ where: { action: { startsWith: 'mail_' } } }); expect(l.length).toBeGreaterThan(0); expect(JSON.stringify(l.map((e) => [e.before, e.after, e.reason]))).not.toMatch(/colaborador|encarregado@|Prazo|http/); });
});

describe('administração', () => {
  it('só o administrador vê e altera, com identidade confirmada', async () => {
    const v = (await admin.get('/admin/mail')).body; expect(v).toMatchObject({ real: true, ready: true, certificate: { days: expect.any(Number) } }); expect(JSON.stringify(v)).not.toContain('PRIVATE');
    for (const c of [cgdp, dpo, a]) for (const r of [c.get('/admin/mail'), c.get('/admin/mail/messages'), c.put('/admin/mail', { ...input(), version: v.version }), c.post('/admin/mail/test')]) expect((await r).status).toBe(404);
    const cold = await h.login('admin-2'); for (const r of [cold.put('/admin/mail', { ...input(), version: v.version }), cold.post('/admin/mail/test')]) expect((await r).body.code).toBe('REAUTH_REQUIRED');
    expect((await cold.put('/admin/parameters/notifications', { value: {}, version: 0 })).body.code).toBe('REAUTH_REQUIRED');
    expect((await admin.put('/admin/mail', { ...input({ domains: ['EXAMPLE.com', 'example.com'] }), version: v.version })).status).toBe(204); expect((await admin.get('/admin/mail')).body.config.domains).toEqual(['example.com']); expect((await admin.put('/admin/mail', { ...input(), version: v.version })).status).toBe(409);
    expect(await h.c.auditEvent.findFirst({ where: { action: 'mail_changed' } })).toMatchObject({ severity: 7 });
  });
  it('recusa dado inválido e não aceita senha nem segredo', async () => {
    const { version } = (await admin.get('/admin/mail')).body; for (const o of [{ sender: 'x' }, { tenantId: 'x' }, { domains: ['*'] }, { domains: ['com'] }, { domains: ['a b.com'] }, { types: ['tudo'] }, { password: 'x' }, { clientSecret: 'x' }]) expect((await admin.put('/admin/mail', { ...input(o), version })).status, JSON.stringify(o)).toBe(422);
    expect((await admin.put('/admin/mail', { ...input({ sender: '' }), version })).body.details).toEqual([{ field: 'sender', code: 'REQUIRED' }]);
  });
  it('o teste vai só para a própria pessoa, e a recusa da Microsoft aparece', async () => {
    expect((await admin.post('/admin/mail/test')).status).toBe(204); expect(sent.map((m) => m.to)).toEqual([await to(admin)]); fail = () => Promise.reject(new MailError('DENIED')); expect((await admin.post('/admin/mail/test')).body.code).toBe('MAIL_DENIED');
    const list = await admin.get('/admin/mail/messages'); expect(list.status, list.text).toBe(200); const { items } = list.body; expect(items.map((i: { status: string }) => i.status)).toEqual(['FAILED', 'SENT']); expect(items[1]).toMatchObject({ body: null, email: null });
  });
  it('avisa o administrador 30 dias antes de o certificado vencer', async () => { const told = async (c: Client) => (await c.get('/notifications')).body.filter((n: { type: string }) => n.type === 'mailCertificate').length; expect(await told(admin)).toBe(1); expect(await told(cgdp)).toBe(0); });
  it('a cópia do sistema não leva a configuração nem o certificado', async () => { const j = await admin.post('/admin/backup/export/full'), f = [...h.files.entries()].find(([x]) => x.endsWith(j.body.id as string))![1].toString(); expect(f).not.toContain(SENDER); expect(f).not.toContain(APP); });
});

describe('envio simulado', () => {
  it('é o padrão: gera a mensagem para conferência e nunca chama a Microsoft', async () => {
    const s = await createHarness(); try {
      const m = s.service(MailService); let calls = 0; m.deliver = async () => { calls++; }; const adm = await s.login('admin', { reauth: true }); expect((await adm.get('/admin/mail')).body).toMatchObject({ real: false, ready: false }); expect((await adm.post('/admin/mail/test')).body.code).toBe('MAIL_NOT_SET');
      expect((await adm.put('/admin/mail', { ...input({ sender: '', tenantId: '', clientId: '' }), version: 0 })).status).toBe(204); expect((await adm.post('/admin/mail/test')).status).toBe(204); expect(calls).toBe(0);
      expect((await adm.get('/admin/mail/messages')).body.items[0]).toMatchObject({ status: 'SIMULATED', kind: 'TEST', subject: 'CSD Privacy: teste de envio' });
    } finally { await s.close(); }
  });
});

describe('identificação na Microsoft', () => {
  const c = readCredential(CERT), msg: Outgoing = { sender: SENDER, tenantId: TENANT, clientId: APP, to: 'p@example.com', subject: 'Assunto', body: 'Texto' };
  it('assina com o certificado, em PS256, por 5 minutos', () => {
    const [h1, p1, s1] = assertion(c, TENANT, APP).split('.') as [string, string, string], read = (x: string) => JSON.parse(Buffer.from(x, 'base64url').toString());
    expect(read(h1)).toEqual({ alg: 'PS256', typ: 'JWT', 'x5t#S256': Buffer.from(c.cert.fingerprint256.replaceAll(':', ''), 'hex').toString('base64url') }); const p = read(p1); expect(p).toMatchObject({ iss: APP, sub: APP, aud: `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token` }); expect(p.exp - p.nbf).toBe(300);
    expect(verify('sha256', Buffer.from(`${h1}.${p1}`), { key: c.cert.publicKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }, Buffer.from(s1, 'base64url'))).toBe(true);
  });
  it('pede o acesso e envia pela caixa configurada, sem senha', async () => {
    const calls: { url: string; init: RequestInit }[] = [], http = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return url.includes('/token') ? Response.json({ access_token: 'abc' }) : new Response(null, { status: 202 }); }) as unknown as typeof fetch;
    await sendGraph(c, msg, http); expect(calls.map((x) => x.url)).toEqual([`https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`, 'https://graph.microsoft.com/v1.0/users/avisos%40example.com/sendMail']);
    const form = new URLSearchParams(calls[0]!.init.body as string); expect([...form.keys()].sort()).toEqual(['client_assertion', 'client_assertion_type', 'client_id', 'grant_type', 'scope']); expect(calls.every((x) => x.init.redirect === 'error')).toBe(true);
    expect(JSON.parse(calls[1]!.init.body as string)).toEqual({ message: { subject: 'Assunto', body: { contentType: 'Text', content: 'Texto' }, toRecipients: [{ emailAddress: { address: 'p@example.com' } }] }, saveToSentItems: false });
  });
  it.each([['token', 401, 'AUTH'], ['token', 400, 'AUTH'], ['token', 503, 'CONNECT'], ['mail', 403, 'DENIED'], ['mail', 404, 'REJECTED'], ['mail', 429, 'BUSY'], ['mail', 500, 'CONNECT']])('%s com %i vira %s', async (where, status, code) => {
    const http = (async (url: string) => (url.includes('/token') === (where === 'token') ? new Response('detalhe', { status }) : Response.json({ access_token: 'abc' }))) as unknown as typeof fetch; await expect(sendGraph(c, msg, http)).rejects.toMatchObject({ code });
  });
  it('a partida recusa envio real sem certificado ou com chave que não corresponde', () => {
    const env = { APP_ENV: 'DEV', APP_BASE_URL: 'http://localhost:5173', DATABASE_URL: 'x', CONFIG_ENCRYPTION_KEY: `k1:${Buffer.alloc(32, 1).toString('base64')}`, SESSION_SECRET: 'x'.repeat(40), S3_REGION: 'r', S3_BUCKET: 'b', AUDIT_BUCKET: 'b' };
    expect(loadEnv(env).MAIL_MODE).toBe('simulated'); expect(() => loadEnv({ ...env, MAIL_MODE: 'graph' })).toThrow(/MAIL_CERTIFICATE/); expect(loadEnv({ ...env, MAIL_MODE: 'graph', MAIL_CERTIFICATE: CERT }).MAIL_MODE).toBe('graph');
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, onlyCert = Buffer.from(CERT, 'base64').toString().replace(/-----BEGIN PRIVATE[\s\S]+?END PRIVATE KEY-----\n/, ''); expect(() => loadEnv({ ...env, MAIL_CERTIFICATE: Buffer.from(other + onlyCert).toString('base64') })).toThrow(/MAIL_CERTIFICATE/);
  });
});
