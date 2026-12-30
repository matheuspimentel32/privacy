/** Emissor SAML de desenvolvimento e teste. Nunca é usado fora de DEV. */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SignedXml } from 'xml-crypto';

export interface KeyPair { key: string; cert: string }
export function createKeyPair(days = 365): KeyPair {
  const dir = mkdtempSync(join(tmpdir(), 'csd-idp-'));
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-nodes', '-days', String(days), '-subj', '/CN=CSD Dev IdP', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem')], { stdio: 'ignore' });
    return { key: readFileSync(join(dir, 'k.pem'), 'utf8'), cert: readFileSync(join(dir, 'c.pem'), 'utf8') };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

export interface DevUser { login: string; name: string; email: string; objectId: string; groups: string[]; profile: string }
const g = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
export const GROUPS = { admin: g(1), officer: g(2), cgdp: g(3), staff: g(4), auditor: g(5), risk: g(6), riskOwner: g(7), departmentA: g(11), departmentB: g(12) } as const;
const user = (n: number, login: string, name: string, profile: string, groups: string[]): DevUser => ({ login, name, email: `${login}@example.com`, objectId: `10000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`, groups, profile });
/** Pessoas fictícias, uma por perfil. */
export const USERS: DevUser[] = [
  user(1, 'admin', 'Pessoa Administradora', 'Administrador', [GROUPS.admin]),
  user(2, 'encarregado', 'Pessoa Encarregada', 'Encarregado (DPO)', [GROUPS.officer]),
  user(3, 'cgdp', 'Pessoa do CGDP', 'Membro do CGDP', [GROUPS.cgdp]),
  user(4, 'colaborador-a', 'Colaborador do Departamento A', 'Colaborador', [GROUPS.staff, GROUPS.departmentA]),
  user(5, 'colaborador-b', 'Colaborador do Departamento B', 'Colaborador', [GROUPS.staff, GROUPS.departmentB]),
  user(6, 'auditoria', 'Pessoa Auditora', 'Auditor', [GROUPS.auditor]),
  user(7, 'substituto', 'Pessoa Encarregada Substituta', 'Encarregado (DPO)', [GROUPS.officer]),
  user(8, 'admin-2', 'Segunda Pessoa Administradora', 'Administrador', [GROUPS.admin]),
  user(9, 'sem-grupo', 'Pessoa sem Grupo', 'Sem acesso', []),
  user(10, 'riscos', 'Pessoa de Riscos', 'Riscos (GRC)', [GROUPS.risk]),
  user(11, 'gestor-a', 'Gestor do Departamento A', 'Responsável pelo risco', [GROUPS.riskOwner, GROUPS.departmentA]),
  user(12, 'gestor-b', 'Gestor do Departamento B', 'Responsável pelo risco', [GROUPS.riskOwner, GROUPS.departmentB]),
];
export const TENANT = '20000000-0000-4000-8000-000000000001';
export const ISSUER = `https://sts.windows.net/${TENANT}/`;

export interface ResponseOptions {
  acs: string; audience: string; inResponseTo: string; user: Pick<DevUser, 'name' | 'email' | 'objectId' | 'groups'>; keys: KeyPair;
  issuer?: string; tenant?: string; destination?: string; recipient?: string; notOnOrAfter?: Date; notBefore?: Date; authnInstant?: Date; assertionId?: string;
  signatureAlgorithm?: string; digestAlgorithm?: string; signed?: boolean; omitGroups?: boolean;
}
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const sha = (n: string) => `http://www.w3.org/2001/04/xml${n}`;

export function buildXml(o: ResponseOptions): string {
  const now = new Date(), iso = (d: Date) => d.toISOString(), end = o.notOnOrAfter ?? new Date(now.getTime() + 300_000), id = o.assertionId ?? `_${randomUUID()}`;
  const attribute = (name: string, values: string[]) => `<Attribute Name="${name}">${values.map((v) => `<AttributeValue>${esc(v)}</AttributeValue>`).join('')}</Attribute>`;
  const ms = 'http://schemas.microsoft.com', issuer = esc(o.issuer ?? ISSUER);
  const assertion = `<Assertion xmlns="urn:oasis:names:tc:SAML:2.0:assertion" ID="${id}" IssueInstant="${iso(now)}" Version="2.0"><Issuer>${issuer}</Issuer><Subject><NameID Format="urn:oasis:names:tc:SAML:2.0:nameid-format:persistent">${o.user.objectId}</NameID><SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><SubjectConfirmationData InResponseTo="${esc(o.inResponseTo)}" NotOnOrAfter="${iso(end)}" Recipient="${esc(o.recipient ?? o.acs)}"/></SubjectConfirmation></Subject><Conditions NotBefore="${iso(o.notBefore ?? new Date(now.getTime() - 60_000))}" NotOnOrAfter="${iso(end)}"><AudienceRestriction><Audience>${esc(o.audience)}</Audience></AudienceRestriction></Conditions><AttributeStatement>${attribute(`${ms}/identity/claims/tenantid`, [o.tenant ?? TENANT])}${attribute(`${ms}/identity/claims/objectidentifier`, [o.user.objectId])}${attribute(`${ms}/identity/claims/displayname`, [o.user.name])}${attribute('http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress', [o.user.email])}${o.omitGroups || !o.user.groups.length ? '' : attribute(`${ms}/ws/2008/06/identity/claims/groups`, o.user.groups)}</AttributeStatement><AuthnStatement AuthnInstant="${iso(o.authnInstant ?? now)}" SessionIndex="${id}"><AuthnContext><AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:Password</AuthnContextClassRef></AuthnContext></AuthnStatement></Assertion>`;
  const xml = `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ID="_${randomUUID()}" Version="2.0" IssueInstant="${iso(now)}" Destination="${esc(o.destination ?? o.acs)}" InResponseTo="${esc(o.inResponseTo)}"><Issuer xmlns="urn:oasis:names:tc:SAML:2.0:assertion">${issuer}</Issuer><samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>${assertion}</samlp:Response>`;
  if (o.signed === false) return xml;
  const s = new SignedXml({ privateKey: o.keys.key, publicCert: o.keys.cert, signatureAlgorithm: o.signatureAlgorithm ?? sha('dsig-more#rsa-sha256'), canonicalizationAlgorithm: 'http://www.w3.org/2001/10/xml-exc-c14n#' });
  s.addReference({ xpath: "//*[local-name(.)='Assertion']", digestAlgorithm: o.digestAlgorithm ?? sha('enc#sha256'), transforms: ['http://www.w3.org/2000/09/xmldsig#enveloped-signature', 'http://www.w3.org/2001/10/xml-exc-c14n#'] });
  s.computeSignature(xml, { location: { reference: "//*[local-name(.)='Assertion']/*[local-name(.)='Issuer']", action: 'after' } });
  return s.getSignedXml();
}
export const buildResponse = (o: ResponseOptions): string => Buffer.from(buildXml(o)).toString('base64');
