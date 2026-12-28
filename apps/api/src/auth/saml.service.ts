import { X509Certificate } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { SAML, ValidateInResponseTo, type Profile } from '@node-saml/node-saml';
import { DOMParser, type Document, type Element } from '@xmldom/xmldom';
import { randomToken, sha256 } from '../core/crypto.js';
import { Db } from '../core/db.js';
import { ENV, type Env } from '../core/env.js';
import { AppError } from '../core/errors.js';
import type { SsoConfig } from '../generated/prisma/client.js';

export type SamlPurpose = 'LOGIN' | 'REAUTH' | 'TEST';
export interface SamlIdentity { objectId: string; name: string; email: string; groups: string[]; nameId: string; sessionIndex: string | null; authnInstant: Date; assertionId: string; expiresAt: Date }
export const SKEW_MS = 120_000;
const REQUEST_MS = 10 * 60_000;
export const CLAIMS = {
  objectId: 'http://schemas.microsoft.com/identity/claims/objectidentifier', name: 'http://schemas.microsoft.com/identity/claims/displayname',
  email: 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress', groups: 'http://schemas.microsoft.com/ws/2008/06/identity/claims/groups',
};
export const TENANT_CLAIM = 'http://schemas.microsoft.com/identity/claims/tenantid';
const NS = { p: 'urn:oasis:names:tc:SAML:2.0:protocol', a: 'urn:oasis:names:tc:SAML:2.0:assertion', ds: 'http://www.w3.org/2000/09/xmldsig#' };
const SIGNATURES = new Set(['256', '384', '512'].map((n) => `http://www.w3.org/2001/04/xmldsig-more#rsa-sha${n}`));
const DIGESTS = new Set(['http://www.w3.org/2001/04/xmlenc#sha256', 'http://www.w3.org/2001/04/xmldsig-more#sha384', 'http://www.w3.org/2001/04/xmlenc#sha512']);

const fail = (reason: string): never => { throw new AppError('SAML_INVALID', 401, { reason }); };
/** Sem DTD nem entidades externas. Qualquer aviso do leitor de XML é erro. */
export function parseXml(xml: string): Document {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) fail('dtd');
  try { return new DOMParser({ onError: () => { throw new Error('xml'); } }).parseFromString(xml, 'text/xml'); } catch { return fail('xml'); }
}
const all = (d: Document | Element, ns: string, tag: string): Element[] => Array.from(d.getElementsByTagNameNS(ns, tag) as unknown as ArrayLike<Element>);
const attr = (e: Element | undefined, n: string): string => e?.getAttribute(n) ?? '';

export function normalizeCert(pem: string): string {
  const b = pem.replace(/-----(BEGIN|END) CERTIFICATE-----/g, '').replace(/\s+/g, '');
  if (/PRIVATE KEY/.test(pem) || !/^[A-Za-z0-9+/]+=*$/.test(b)) throw new AppError('CERTIFICATE_INVALID', 422);
  try { new X509Certificate(Buffer.from(b, 'base64')); } catch { throw new AppError('CERTIFICATE_INVALID', 422); }
  return b;
}
export function certInfo(b64: string): { validTo: string; fingerprint: string } {
  const c = new X509Certificate(Buffer.from(b64, 'base64'));
  return { validTo: new Date(c.validTo).toISOString(), fingerprint: c.fingerprint256 };
}

@Injectable()
export class SamlService {
  constructor(@Inject(Db) private readonly db: Db, @Inject(ENV) private readonly env: Env) {}
  get entityId(): string { return `${this.env.APP_BASE_URL}/api/auth/saml/metadata`; }
  get acsUrl(): string { return `${this.env.APP_BASE_URL}/api/auth/saml/acs`; }

  /** Fora de DEV só o emissor do Entra ID é aceito, com o tenant informado. */
  checkIssuer(c: { idpIssuer: string; tenantId: string; loginUrl: string; logoutUrl?: string }): void {
    if (this.env.APP_ENV === 'DEV') return;
    const host = (u: string) => new URL(u).hostname, urls = [c.loginUrl, c.logoutUrl].filter((x): x is string => !!x);
    if (c.idpIssuer !== `https://sts.windows.net/${c.tenantId}/` || urls.some((u) => !u.startsWith('https://') || host(u) !== 'login.microsoftonline.com' || !u.includes(c.tenantId))) throw new AppError('SSO_ISSUER', 422);
  }
  active(): Promise<SsoConfig | null> { return this.db.client.ssoConfig.findFirst({ where: { status: 'ACTIVE' } }); }

  private client(c: SsoConfig, opts: { requestId?: string; force?: boolean } = {}): SAML {
    return new SAML({
      issuer: this.entityId, audience: this.entityId, callbackUrl: this.acsUrl, entryPoint: c.loginUrl, ...(c.logoutUrl ? { logoutUrl: c.logoutUrl } : {}),
      idpCert: c.certificates, idpIssuer: c.idpIssuer, wantAssertionsSigned: true, wantAuthnResponseSigned: false, acceptedClockSkewMs: SKEW_MS,
      identifierFormat: null, disableRequestedAuthnContext: true, forceAuthn: opts.force ?? false,
      validateInResponseTo: ValidateInResponseTo.always, requestIdExpirationPeriodMs: REQUEST_MS,
      ...(opts.requestId ? { generateUniqueId: () => opts.requestId! } : {}),
      cacheProvider: {
        saveAsync: async (_k, value) => ({ value, createdAt: Date.now() }),
        getAsync: async (key) => (await this.db.client.samlRequest.findFirst({ where: { id: key, usedAt: null, expiresAt: { gt: new Date() } } }))?.createdAt.toISOString() ?? null,
        removeAsync: async (key) => key,
      },
    });
  }

  async start(config: SsoConfig, purpose: SamlPurpose, returnTo: string, sessionId: string | null): Promise<{ url: string; browser: string }> {
    this.checkIssuer(config);
    const id = `_${randomToken(24)}`, browser = randomToken();
    await this.db.client.samlRequest.create({ data: { id, browserHash: sha256(browser), purpose, returnTo, sessionId, configId: config.id, expiresAt: new Date(Date.now() + REQUEST_MS) } });
    const url = await this.client(config, { requestId: id, force: purpose === 'REAUTH' }).getAuthorizeUrlAsync('', undefined, {});
    return { url, browser };
  }

  /** Conferências sobre a resposta inteira, antes da assinatura. Nada daqui é usado como identidade. */
  private inspect(xml: string): string {
    const d = parseXml(xml), root = d.documentElement as Element | null;
    if (!root || root.namespaceURI !== NS.p || root.localName !== 'Response') return fail('response');
    // Uma única assertion, filha direta da resposta: sem espaço para assinatura deslocada.
    const list = all(d, NS.a, 'Assertion');
    if (list.length !== 1 || list[0]!.parentNode !== root || all(d, NS.a, 'EncryptedAssertion').length) fail('assertion_count');
    const ids = Array.from(d.getElementsByTagName('*') as unknown as ArrayLike<Element>).map((e) => attr(e, 'ID')).filter(Boolean);
    if (new Set(ids).size !== ids.length) fail('duplicate_id');
    if (attr(root, 'Destination') !== this.acsUrl) fail('destination');
    if (all(d, NS.ds, 'SignatureMethod').some((e) => !SIGNATURES.has(attr(e, 'Algorithm'))) || all(d, NS.ds, 'DigestMethod').some((e) => !DIGESTS.has(attr(e, 'Algorithm')))) fail('algorithm');
    return attr(root, 'InResponseTo') || fail('unsolicited');
  }

  async finish(samlResponse: string, browser: string | null): Promise<{ identity: SamlIdentity; request: { purpose: SamlPurpose; returnTo: string; sessionId: string | null; createdAt: Date }; config: SsoConfig }> {
    if (samlResponse.length > 400_000) fail('size');
    const requestId = this.inspect(Buffer.from(samlResponse, 'base64').toString('utf8'));
    const req = await this.db.client.samlRequest.findUnique({ where: { id: requestId } });
    if (!req || !browser || req.browserHash !== sha256(browser)) return fail('unsolicited');
    if (req.usedAt || req.expiresAt < new Date()) return fail('request_used');
    const config = await this.db.client.ssoConfig.findFirst({ where: { id: req.configId, status: req.purpose === 'TEST' ? 'DRAFT' : 'ACTIVE' } });
    if (!config) return fail('config');
    this.checkIssuer(config);
    let profile: Profile | null = null;
    try { ({ profile } = await this.client(config).validatePostResponseAsync({ SAMLResponse: samlResponse })); } catch { return fail('signature_or_conditions'); }
    const signed = profile?.getAssertionXml?.();
    if (!signed) return fail('assertion');
    const identity = this.read(signed, config, requestId);
    // Uso único do pedido e da assertion, na mesma transação.
    await this.db.tx(async (tx) => {
      if ((await tx.samlRequest.updateMany({ where: { id: requestId, usedAt: null }, data: { usedAt: new Date() } })).count !== 1) fail('request_used');
      if ((await tx.samlAssertion.createMany({ data: { id: identity.assertionId, expiresAt: identity.expiresAt }, skipDuplicates: true })).count !== 1) fail('replay');
    });
    return { identity, request: { purpose: req.purpose as SamlPurpose, returnTo: req.returnTo, sessionId: req.sessionId, createdAt: req.createdAt }, config };
  }

  /** Lê somente o elemento cuja assinatura foi conferida. */
  private read(signedXml: string, c: SsoConfig, requestId: string): SamlIdentity {
    const a = parseXml(signedXml).documentElement as Element, now = Date.now(), claims = c.claims as Record<keyof typeof CLAIMS, string>;
    if (a.localName !== 'Assertion' || a.namespaceURI !== NS.a) fail('assertion');
    if (all(a, NS.a, 'Issuer')[0]?.textContent?.trim() !== c.idpIssuer) fail('issuer');
    const conf = all(a, NS.a, 'SubjectConfirmationData')[0];
    if (attr(conf, 'Recipient') !== this.acsUrl) fail('recipient');
    if (attr(conf, 'InResponseTo') !== requestId) fail('in_response_to');
    const conditions = all(a, NS.a, 'Conditions')[0];
    const limits = [attr(conf, 'NotOnOrAfter'), attr(conditions, 'NotOnOrAfter')].map((x) => Date.parse(x));
    if (limits.some((x) => !Number.isFinite(x) || x + SKEW_MS <= now)) fail('expired');
    if (!all(a, NS.a, 'Audience').some((e) => e.textContent?.trim() === this.entityId)) fail('audience');
    const stmt = all(a, NS.a, 'AuthnStatement')[0], authnInstant = new Date(attr(stmt, 'AuthnInstant'));
    if (Number.isNaN(authnInstant.getTime()) || authnInstant.getTime() > now + SKEW_MS) fail('authn_instant');
    const values = (name: string) => all(a, NS.a, 'Attribute').filter((e) => attr(e, 'Name') === name).flatMap((e) => all(e, NS.a, 'AttributeValue')).map((e) => e.textContent?.trim() ?? '').filter(Boolean);
    if (values(TENANT_CLAIM)[0]?.toLowerCase() !== c.tenantId) fail('tenant');
    const objectId = values(claims.objectId)[0]?.toLowerCase() ?? '';
    if (!/^[0-9a-f-]{36}$/.test(objectId)) fail('object_id');
    const assertionId = attr(a, 'ID');
    if (!assertionId) fail('assertion_id');
    return {
      objectId, name: (values(claims.name)[0] ?? '').slice(0, 200), email: (values(claims.email)[0] ?? '').slice(0, 200), groups: values(claims.groups).map((g) => g.toLowerCase()).slice(0, 200),
      nameId: all(a, NS.a, 'NameID')[0]?.textContent?.trim() ?? '', sessionIndex: attr(stmt, 'SessionIndex') || null, authnInstant, assertionId: sha256(assertionId),
      expiresAt: new Date(Math.max(...limits) + SKEW_MS + 60_000),
    };
  }
  async logoutUrl(s: { nameId: string | null; sessionIndex: string | null }): Promise<string | null> {
    const c = await this.active();
    if (!c?.logoutUrl || !s.nameId) return null;
    return this.client(c).getLogoutUrlAsync({ issuer: c.idpIssuer, nameID: s.nameId, nameIDFormat: 'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent', ...(s.sessionIndex ? { sessionIndex: s.sessionIndex } : {}) } as Profile, '', {});
  }
  metadata(): string {
    return `<?xml version="1.0"?><EntityDescriptor xmlns="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${this.entityId}"><SPSSODescriptor WantAssertionsSigned="true" protocolSupportEnumeration="${NS.p}"><AssertionConsumerService index="1" isDefault="true" Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="${this.acsUrl}"/></SPSSODescriptor></EntityDescriptor>`;
  }
}
