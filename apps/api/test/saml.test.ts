import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { buildXml, GROUPS, ISSUER } from '@csd/dev-idp';
import { buckets } from '../src/auth/guard.js';
import { ACS, AUDIENCE, createHarness, type Harness, person } from './harness.js';

let h: Harness;
beforeAll(async () => { h = await createHarness(); });
beforeEach(() => buckets.clear());
afterAll(() => h.close());
const b64 = (s: string) => Buffer.from(s).toString('base64');
const refused = async (make: (id: string) => string, reason: string | RegExp, useBrowser = true) => {
  const s = await h.start(), r = await h.acs(make(s.id), useBrowser ? s.browser : '');
  expect(r.text).toContain('erro=SAML_INVALID');
  expect(String(r.headers['set-cookie'])).not.toMatch(/csd_session=[^;]/);
  const e = await h.c.auditEvent.findFirst({ where: { action: 'login_failure' }, orderBy: { id: 'desc' } });
  expect(e?.result).toBe('denied'); expect(e?.reason).toMatch(reason);
};
const dpo = person('encarregado');

describe('entrada por SAML', () => {
  it('entra, cria a sessão Strict e registra na trilha', async () => {
    const s = await h.start('/api/auth/login?returnTo=/inventario?status=pending');
    expect(s.xml).toContain('AuthnRequest');
    const r = await h.acs(h.respond(s.id, dpo), s.browser), cookie = String(r.headers['set-cookie']);
    expect(r.text).toContain('url=/inventario?status=pending');
    expect(cookie).toMatch(/__Host-csd_session=[^;]+;.*HttpOnly; Secure; SameSite=Strict/);
    const u = await h.c.appUser.findUniqueOrThrow({ where: { objectId: dpo.objectId } });
    expect(u.name).toBe(dpo.name);
    expect(await h.c.auditEvent.count({ where: { action: 'login', actorUserId: u.id } })).toBe(1);
  });
  it('vincula a pessoa pelo Object ID, mesmo com e-mail trocado', async () => {
    await h.login('cgdp'); const s = await h.start();
    await h.acs(h.respond(s.id, { ...person('cgdp'), email: dpo.email }), s.browser);
    expect(await h.c.appUser.count({ where: { email: dpo.email } })).toBe(2);
  });
  it.each([['https://exemplo.com'], ['//exemplo.com'], ['/\\exemplo.com'], ['/api/auth/logout'], ['javascript:alert(1)']])('não redireciona para %s', async (to) => {
    const s = await h.start(`/api/auth/login?returnTo=${encodeURIComponent(to)}`), r = await h.acs(h.respond(s.id, dpo), s.browser);
    expect(r.text).toContain('url=/"');
  });
});

describe('respostas recusadas', () => {
  const k = () => inject('keys');
  it('sem assinatura', () => refused((id) => h.respond(id, dpo, { signed: false }), 'signature_or_conditions'));
  it('assinada por outra chave', () => refused((id) => h.respond(id, dpo, { keys: inject('otherKeys') }), 'signature_or_conditions'));
  it('conteúdo adulterado depois da assinatura', () => refused((id) => b64(buildXml({ acs: ACS, audience: AUDIENCE, inResponseTo: id, user: dpo, keys: k() }).replace(GROUPS.officer, GROUPS.admin)), 'signature_or_conditions'));
  it('algoritmo SHA-1', () => refused((id) => h.respond(id, dpo, { signatureAlgorithm: 'http://www.w3.org/2000/09/xmldsig#rsa-sha1', digestAlgorithm: 'http://www.w3.org/2000/09/xmldsig#sha1' }), 'algorithm'));
  it('de outro tenant', () => refused((id) => h.respond(id, dpo, { tenant: '20000000-0000-4000-8000-000000000099' }), 'tenant'));
  it('de outro emissor', () => refused((id) => h.respond(id, dpo, { issuer: ISSUER.replace('01/', '02/') }), /signature_or_conditions|issuer/));
  it('para outra audiência', () => refused((id) => h.respond(id, dpo, { audience: 'https://outro' }), /signature_or_conditions|audience/));
  it('com outro destino', () => refused((id) => h.respond(id, dpo, { destination: 'https://outro/acs' }), 'destination'));
  it('com outro destinatário', () => refused((id) => h.respond(id, dpo, { recipient: 'https://outro/acs' }), /signature_or_conditions|recipient/));
  it('vencida além da tolerância', () => refused((id) => h.respond(id, dpo, { notOnOrAfter: new Date(Date.now() - 180_000), notBefore: new Date(Date.now() - 600_000) }), /signature_or_conditions|expired/));
  it('ainda não válida', () => refused((id) => h.respond(id, dpo, { notBefore: new Date(Date.now() + 300_000), notOnOrAfter: new Date(Date.now() + 600_000) }), 'signature_or_conditions'));
  it('não solicitada', () => refused(() => h.respond('_inexistente', dpo), 'unsolicited'));
  it('de outro navegador', () => refused((id) => h.respond(id, dpo), 'unsolicited', false));
  it('com DTD e entidade externa', () => refused((id) => b64(`<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]>${buildXml({ acs: ACS, audience: AUDIENCE, inResponseTo: id, user: dpo, keys: k() })}`), 'dtd'));
  it('com assinatura deslocada: assertion falsa antes da assinada', () => refused((id) => {
    const good = buildXml({ acs: ACS, audience: AUDIENCE, inResponseTo: id, user: dpo, keys: k() });
    const evil = /<Assertion[\s\S]*<\/Assertion>/.exec(buildXml({ acs: ACS, audience: AUDIENCE, inResponseTo: id, user: person('admin'), keys: k(), signed: false }))![0];
    return b64(good.replace('</samlp:Status>', `</samlp:Status>${evil}`));
  }, 'assertion_count'));
  it('com a assertion assinada escondida em outro elemento', () => refused((id) => {
    const good = buildXml({ acs: ACS, audience: AUDIENCE, inResponseTo: id, user: dpo, keys: k() }), signed = /<Assertion[\s\S]*<\/Assertion>/.exec(good)![0];
    return b64(good.replace(signed, `<samlp:Extensions>${signed}</samlp:Extensions>`));
  }, 'assertion_count'));
  it('com comentário dentro do Object ID', () => refused((id) => b64(buildXml({ acs: ACS, audience: AUDIENCE, inResponseTo: id, user: dpo, keys: k() }).replace(`<AttributeValue>${dpo.objectId}`, `<AttributeValue>${dpo.objectId}<!-- x -->0`)), 'signature_or_conditions'));
  it('repetida', async () => {
    const s = await h.start(), v = h.respond(s.id, dpo);
    expect((await h.acs(v, s.browser)).text).not.toContain('erro=');
    expect((await h.acs(v, s.browser)).text).toContain('erro=SAML_INVALID');
  });
  it('repetida ao mesmo tempo: só uma entra', async () => {
    const s = await h.start(), v = h.respond(s.id, dpo), r = await Promise.all([1, 2, 3].map(() => h.acs(v, s.browser)));
    expect(r.filter((x) => !x.text.includes('erro=')).length).toBe(1);
  });
  it('mesma assertion em outro pedido', async () => {
    const a = await h.start(), b = await h.start();
    await h.acs(h.respond(a.id, dpo, { assertionId: '_fixo' }), a.browser);
    expect((await h.acs(h.respond(b.id, dpo, { assertionId: '_fixo' }), b.browser)).text).toContain('erro=SAML_INVALID');
  });
  it('tolera até 2 minutos de diferença de relógio', async () => {
    const s = await h.start();
    expect((await h.acs(h.respond(s.id, dpo, { notOnOrAfter: new Date(Date.now() - 60_000), notBefore: new Date(Date.now() - 600_000) }), s.browser)).text).not.toContain('erro=');
  });
});

describe('acesso pelo grupo', () => {
  const out = async (o: Parameters<Harness['respond']>[2], who = person('sem-grupo')) => { const s = await h.start(); return (await h.acs(h.respond(s.id, who, o), s.browser)).text; };
  it('sem grupo vinculado, não entra', async () => expect(await out({})).toContain('erro=NO_ACCESS'));
  it('sem a claim de grupos, não entra', async () => expect(await out({ omitGroups: true }, dpo)).toContain('erro=NO_ACCESS'));
  it('pessoa desativada não entra e perde a sessão', async () => {
    const c = await h.login('auditoria');
    await h.c.appUser.update({ where: { id: c.userId! }, data: { active: false } });
    expect((await c.get('/dashboard')).status).toBe(401);
    expect(await out({}, person('auditoria'))).toContain('erro=NO_ACCESS');
    await h.c.appUser.update({ where: { id: c.userId! }, data: { active: true } });
  });
  it('grupo desvinculado derruba a sessão na requisição seguinte', async () => {
    const c = await h.login('auditoria'), g = await h.c.groupRole.findUniqueOrThrow({ where: { objectId: GROUPS.auditor } });
    await h.c.groupRole.delete({ where: { objectId: GROUPS.auditor } });
    expect((await c.get('/dashboard')).body.code).toBe('SESSION_EXPIRED');
    await h.c.groupRole.create({ data: g });
  });
});

describe('sessão', () => {
  it('inatividade encerra', async () => {
    const c = await h.login('encarregado');
    await h.c.session.updateMany({ where: { userId: c.userId }, data: { lastSeenAt: new Date(Date.now() - 31 * 60_000) } });
    expect((await c.get('/dashboard')).body.code).toBe('SESSION_EXPIRED');
  });
  it('duração máxima encerra', async () => {
    const c = await h.login('encarregado');
    await h.c.session.updateMany({ where: { userId: c.userId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await c.get('/dashboard')).status).toBe(401);
  });
  it('revalidação exige novo pedido e troca a sessão', async () => {
    const c = await h.login('encarregado');
    await h.c.session.updateMany({ where: { userId: c.userId }, data: { validatedAt: new Date(Date.now() - 31 * 60_000) } });
    expect((await c.get('/dashboard')).body.code).toBe('REVALIDATE_REQUIRED');
    const s = await h.start('/api/auth/login?returnTo=/dpias', c.cookie);
    expect((await h.acs(h.respond(s.id, dpo), s.browser)).text).toContain('url=/dpias');
    expect((await c.get('/dashboard')).body.code).toBe('UNAUTHENTICATED');
  });
  it('sair encerra no servidor e aciona o logoff do Entra ID', async () => {
    const c = await h.login('encarregado'), r = await c.post('/auth/logout');
    expect(r.body.redirect).toContain('http://127.0.0.1:4100/logout?SAMLRequest=');
    expect((await c.get('/auth/me')).status).toBe(401);
  });
  it('o identificador da sessão não fica no banco nem na trilha', async () => {
    const c = await h.login('encarregado'), token = c.cookie.split('=')[1]!;
    expect(await h.c.session.count({ where: { id: token } })).toBe(0);
    const { rows } = await h.owner.query('SELECT count(*)::int n FROM audit_event a WHERE a::text LIKE $1', [`%${token}%`]);
    expect(rows[0].n).toBe(0);
  });
});

describe('reautenticação', () => {
  const go = async (o: Parameters<Harness['respond']>[2] = {}, who = dpo) => {
    const c = await h.login('encarregado'), s = await h.start('/api/auth/reauth?returnTo=/dpias/1', c.cookie);
    expect(s.xml).toContain('ForceAuthn="true"');
    const r = await h.acs(h.respond(s.id, who, o), s.browser);
    return { text: r.text, at: (await h.c.session.findFirst({ where: { userId: c.userId }, orderBy: { createdAt: 'desc' } }))?.reauthAt ?? null };
  };
  it('confirma a mesma pessoa', async () => { const r = await go(); expect(r.text).toContain('url=/dpias/1'); expect(r.at).not.toBeNull(); });
  it('recusa outra pessoa', async () => { const r = await go({}, person('cgdp')); expect(r.text).toContain('url=/dpias/1?erro=REAUTH_FAILED'); expect(r.at).toBeNull(); });
  it('o aviso de recusa some do endereço na tentativa seguinte', async () => { const c = await h.login('encarregado'), s = await h.start(`/api/auth/reauth?returnTo=${encodeURIComponent('/dpias/1?aba=x&erro=REAUTH_FAILED')}`, c.cookie); expect((await h.acs(h.respond(s.id, dpo), s.browser)).text).toContain('url=/dpias/1?aba=x"'); });
  it('recusa autenticação antiga', async () => { const r = await go({ authnInstant: new Date(Date.now() - 6 * 60_000) }); expect(r.text).toContain('erro=REAUTH_FAILED'); expect(r.at).toBeNull(); });
});
