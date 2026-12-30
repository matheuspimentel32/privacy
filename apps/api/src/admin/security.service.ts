import { Inject, Injectable } from '@nestjs/common';
import { CAPABILITIES, type Capability, DECISION_MODULE, DECISIONS, type groupInput, maxLevel, MODULES, type ModuleKey, type ParameterKey, PARAMETERS, type RoleInput, type SsoInput } from '@csd/shared';
import type { z } from 'zod';
import { certInfo, CLAIMS, normalizeCert, parseXml, SamlService } from '../auth/saml.service.js';
import { SessionService } from '../auth/session.service.js';
import { diff } from '../core/audit.js';
import { actor } from '../core/context.js';
import { Db, LOCKS, lock, mustChange, type Prisma, type Tx } from '../core/db.js';
import { ENV, type Env } from '../core/env.js';
import { AppError, conflict, invalid, notFound, refuse } from '../core/errors.js';
import { Params } from '../core/params.js';

/** Estes grupos alteram segurança ou prazos legais e pedem reautenticação. */
export const CRITICAL_PARAMS: readonly ParameterKey[] = ['security', 'audit', 'requests', 'deadlines', 'risk', 'officer', 'notifications'];
const ADMIN_GROUP: Prisma.GroupRoleWhereInput = { role: { permissions: { some: { module: 'admin', level: 2 } } } };
const capsOf = (r: Record<Capability, boolean>) => Object.fromEntries(CAPABILITIES.map((c) => [c, r[c]])) as Record<Capability, boolean>;

@Injectable()
export class SecurityService {
  constructor(@Inject(Db) private readonly db: Db, @Inject(Params) private readonly params: Params, @Inject(SamlService) private readonly saml: SamlService, @Inject(SessionService) private readonly sessions: SessionService, @Inject(ENV) private readonly env: Env) {}

  /* ---------- Parâmetros ---------- */
  async setParam(key: ParameterKey, raw: unknown, version: number): Promise<void> {
    const r = PARAMETERS[key].safeParse(raw);
    if (!r.success) throw invalid(r.error.issues.map((i) => ({ field: i.path.join('.'), code: 'INVALID' })));
    await this.db.tx(async (tx, log) => {
      const cur = await this.params.withVersion(key, tx);
      if (cur.version !== version) throw conflict();
      if (key === 'officer') { const id = (r.data as { substituteUserId: number | null }).substituteUserId; if (id !== null && !(await tx.appUser.findFirst({ where: { id, active: true, deletedAt: null } }))) throw invalid([{ field: 'substituteUserId', code: 'INVALID' }]); }
      const value = r.data as unknown as Prisma.InputJsonValue, userId = actor().userId;
      if (version) mustChange(await tx.parameter.updateMany({ where: { key, version }, data: { value, updatedBy: userId, version: { increment: 1 } } }));
      else await tx.parameter.create({ data: { key, value, version: 1, updatedBy: userId } });
      log({ module: 'admin', action: 'parameter_changed', entityType: 'parameter', entityId: key, ...diff(cur.value as Record<string, unknown>, r.data as Record<string, unknown>, key === 'officer' ? ['name'] : []), severity: CRITICAL_PARAMS.includes(key) ? 7 : 4 });
    });
  }

  /* ---------- Perfis e grupos ---------- */
  async roles() {
    const rows = await this.db.client.role.findMany({ include: { permissions: true, _count: { select: { groups: true } } }, orderBy: { id: 'asc' } }), mine = actor().access.roleIds;
    return rows.map((r) => ({
      id: r.id, key: r.key, name: r.name, departmentScoped: r.departmentScoped, version: r.version, groups: r._count.groups, own: mine.includes(r.id),
      levels: Object.fromEntries(MODULES.map((m) => [m, Math.min(maxLevel(m), r.permissions.find((p) => p.module === m)?.level ?? 0)])) as Record<ModuleKey, number>, capabilities: capsOf(r),
    }));
  }
  /** Travas que a tela não desliga: administrador não revisa, não aprova nem aceita risco; painel, consulta e trilha são só leitura. */
  private checkRole(d: RoleInput): void {
    if (d.levels.admin === 2 && DECISIONS.some((c) => d.capabilities[c])) throw refuse('ADMIN_CANNOT_DECIDE');
    if (d.levels.admin === 2 && d.departmentScoped) throw refuse('ADMIN_CANNOT_BE_SCOPED');
    for (const m of MODULES) if (d.levels[m] > maxLevel(m)) throw invalid([{ field: `levels.${m}`, code: 'INVALID' }]);
    for (const c of DECISIONS) if (d.capabilities[c] && !d.levels[DECISION_MODULE[c]]) throw invalid([{ field: `capabilities.${c}`, code: 'INVALID' }]);
  }
  private async keepAdmin(tx: Tx): Promise<void> { if (!(await tx.groupRole.count({ where: ADMIN_GROUP }))) throw refuse('LAST_ADMIN'); }
  async saveRole(id: number | null, d: RoleInput, version?: number): Promise<{ id: number }> {
    this.checkRole(d);
    const { access, session, userId } = actor();
    if (id !== null && access.roleIds.includes(id)) throw refuse('OWN_ROLE');
    return this.db.tx(async (tx, log) => {
      await lock(tx, LOCKS.admins);
      const cur = id === null ? null : await tx.role.findUnique({ where: { id }, include: { permissions: true, groups: true } });
      if (id !== null && !cur) throw notFound();
      if (cur?.key === 'admin' && d.levels.admin !== 2) throw refuse('ADMIN_ROLE_FIXED');
      const flags = { name: d.name, departmentScoped: d.departmentScoped, ...d.capabilities, updatedBy: userId };
      let roleId: number;
      if (cur) { roleId = cur.id; mustChange(await tx.role.updateMany({ where: { id: cur.id, version: version ?? -1 }, data: { ...flags, version: { increment: 1 } } })); } else roleId = (await tx.role.create({ data: flags })).id;
      await tx.rolePermission.deleteMany({ where: { roleId } });
      await tx.rolePermission.createMany({ data: MODULES.map((module) => ({ roleId, module, level: d.levels[module] })) });
      if (cur?.permissions.some((p) => p.module === 'admin' && p.level === 2) && session.kind === 'sso') await this.keepAdmin(tx);
      const flat = (x: { name: string; departmentScoped: boolean } & Record<Capability, boolean>, l: Record<string, number>) => ({ name: x.name, departmentScoped: x.departmentScoped, ...capsOf(x), ...l });
      log({ module: 'admin', action: cur ? 'role_updated' : 'role_created', entityType: 'role', entityId: roleId, ...diff(cur ? flat(cur, Object.fromEntries(cur.permissions.map((p) => [p.module, p.level]))) : null, flat({ ...flags, ...d.capabilities }, d.levels)), severity: 8 });
      return { id: roleId };
    });
  }
  async removeRole(id: number): Promise<void> {
    if (actor().access.roleIds.includes(id)) throw refuse('OWN_ROLE');
    await this.db.tx(async (tx, log) => {
      await lock(tx, LOCKS.admins);
      const cur = await tx.role.findUnique({ where: { id }, include: { _count: { select: { groups: true } } } });
      if (!cur) throw notFound();
      if (cur.key === 'admin') throw refuse('ADMIN_ROLE_FIXED');
      if (cur._count.groups) throw refuse('ROLE_IN_USE');
      await tx.role.delete({ where: { id } });
      log({ module: 'admin', action: 'role_deleted', entityType: 'role', entityId: id, before: { name: cur.name }, severity: 8 });
    });
  }
  async groups() {
    const [r, d] = await Promise.all([this.db.client.groupRole.findMany({ include: { role: { select: { name: true } } } }), this.db.client.groupDepartment.findMany({ include: { department: { select: { name: true } } } })]);
    const ids = [...new Set([...r.map((x) => x.objectId), ...d.map((x) => x.objectId)])], mine = actor().session.groups;
    return ids.map((objectId) => { const a = r.find((x) => x.objectId === objectId), b = d.find((x) => x.objectId === objectId); return { objectId, name: a?.name ?? b!.name, roleId: a?.roleId ?? null, roleName: a?.role.name ?? null, departmentId: b?.departmentId ?? null, departmentName: b?.department.name ?? null, own: mine.includes(objectId) }; }).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }
  /** Ninguém altera o próprio perfil, inclusive por um grupo de que faz parte. */
  private notOwn(objectId: string): void { if (actor().session.groups.includes(objectId)) throw refuse('OWN_GROUP'); }
  async saveGroup(g: z.output<typeof groupInput>): Promise<void> {
    this.notOwn(g.objectId);
    await this.db.tx(async (tx, log) => {
      await lock(tx, LOCKS.admins);
      const [a, b, admins] = await Promise.all([tx.groupRole.findUnique({ where: { objectId: g.objectId } }), tx.groupDepartment.findUnique({ where: { objectId: g.objectId } }), tx.groupRole.count({ where: ADMIN_GROUP })]);
      const updatedBy = actor().userId;
      if (g.roleId !== null && !(await tx.role.findUnique({ where: { id: g.roleId } }))) throw invalid([{ field: 'roleId', code: 'INVALID' }]);
      if (g.departmentId !== null && !(await tx.department.findUnique({ where: { id: g.departmentId } }))) throw invalid([{ field: 'departmentId', code: 'INVALID' }]);
      if (g.roleId === null) await tx.groupRole.deleteMany({ where: { objectId: g.objectId } }); else await tx.groupRole.upsert({ where: { objectId: g.objectId }, create: { objectId: g.objectId, name: g.name, roleId: g.roleId, updatedBy }, update: { name: g.name, roleId: g.roleId, updatedBy } });
      if (g.departmentId === null) await tx.groupDepartment.deleteMany({ where: { objectId: g.objectId } }); else await tx.groupDepartment.upsert({ where: { objectId: g.objectId }, create: { objectId: g.objectId, name: g.name, departmentId: g.departmentId, updatedBy }, update: { name: g.name, departmentId: g.departmentId, updatedBy } });
      if (admins) await this.keepAdmin(tx);
      log({ module: 'admin', action: 'group_linked', entityType: 'group', entityId: g.objectId, ...diff({ roleId: a?.roleId ?? null, departmentId: b?.departmentId ?? null }, { roleId: g.roleId, departmentId: g.departmentId }), severity: 8 });
    });
  }
  async removeGroup(objectId: string): Promise<void> {
    this.notOwn(objectId);
    await this.db.tx(async (tx, log) => {
      await lock(tx, LOCKS.admins);
      const admins = await tx.groupRole.count({ where: ADMIN_GROUP });
      const [a, b] = await Promise.all([tx.groupRole.findUnique({ where: { objectId } }), tx.groupDepartment.findUnique({ where: { objectId } })]);
      if (!a && !b) throw notFound();
      await tx.groupRole.deleteMany({ where: { objectId } }); await tx.groupDepartment.deleteMany({ where: { objectId } });
      if (admins) await this.keepAdmin(tx);
      log({ module: 'admin', action: 'group_unlinked', entityType: 'group', entityId: objectId, before: { roleId: a?.roleId ?? null, departmentId: b?.departmentId ?? null }, severity: 8 });
    });
  }

  /* ---------- Pessoas ---------- */
  async users(q: string, page: number, size: number) {
    const where: Prisma.AppUserWhereInput = { deletedAt: null, ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { email: { contains: q, mode: 'insensitive' } }] } : {}) };
    const [total, items] = await Promise.all([this.db.client.appUser.count({ where }), this.db.client.appUser.findMany({ where, orderBy: [{ name: 'asc' }, { id: 'asc' }], skip: (page - 1) * size, take: size, select: { id: true, name: true, email: true, active: true, lastLoginAt: true, version: true } })]);
    return { total, items: items.map((u) => ({ ...u, own: u.id === actor().userId })) };
  }
  async setActive(id: number, active: boolean, version: number): Promise<void> {
    if (id === actor().userId) throw refuse('OWN_USER');
    await this.db.tx(async (tx, log) => {
      await this.stillActive(tx);
      mustChange(await tx.appUser.updateMany({ where: { id, version, deletedAt: null }, data: { active, version: { increment: 1 } } }));
      if (!active) await tx.session.deleteMany({ where: { userId: id } });
      log({ module: 'admin', action: active ? 'user_activated' : 'user_deactivated', entityType: 'app_user', entityId: id, severity: 7 });
    });
  }
  /** Apaga os dados pessoais. O número fica, para a trilha continuar legível. */
  async eraseUser(id: number): Promise<void> {
    if (id === actor().userId) throw refuse('OWN_USER');
    await this.db.tx(async (tx, log) => {
      await this.stillActive(tx);
      const { count } = await tx.appUser.updateMany({ where: { id, deletedAt: null }, data: { name: null, email: null, objectId: null, groups: [], active: false, deletedAt: new Date(), version: { increment: 1 } } });
      if (!count) throw notFound();
      await tx.session.deleteMany({ where: { userId: id } });
      await tx.notification.deleteMany({ where: { userId: id } }); await tx.mailItem.deleteMany({ where: { userId: id } }); await tx.mailMessage.deleteMany({ where: { userId: id } });
      log({ module: 'admin', action: 'user_erased', entityType: 'app_user', entityId: id, severity: 7 });
    });
  }
  /** Dois administradores que se desativam ao mesmo tempo: o segundo é recusado. */
  private async stillActive(tx: Tx): Promise<void> {
    await lock(tx, LOCKS.admins);
    const { userId } = actor();
    if (userId !== null && !(await tx.appUser.findFirst({ where: { id: userId, active: true } }))) throw new AppError('SESSION_EXPIRED', 401);
  }

  /* ---------- SSO ---------- */
  async sso() {
    const rows = await this.db.client.ssoConfig.findMany({ where: { status: { in: ['ACTIVE', 'DRAFT'] } } });
    const view = (s: string) => { const c = rows.find((x) => x.status === s); return c ? { id: c.id, version: c.version, metadataUrl: c.metadataUrl, idpIssuer: c.idpIssuer, loginUrl: c.loginUrl, logoutUrl: c.logoutUrl, tenantId: c.tenantId, claims: c.claims, certificates: c.certificates.map((x) => ({ value: x, ...certInfo(x) })), testedAt: c.testedAt, activatedAt: c.activatedAt } : null; };
    return { entityId: this.saml.entityId, acsUrl: this.saml.acsUrl, active: view('ACTIVE'), draft: view('DRAFT'), defaultClaims: CLAIMS, adminGroups: await this.db.client.groupRole.count({ where: ADMIN_GROUP }) };
  }
  async saveSso(d: SsoInput): Promise<void> {
    this.saml.checkIssuer(d);
    if (this.env.APP_ENV !== 'DEV' && d.metadataUrl) this.metadataAllowed(d.metadataUrl);
    const { version, ...rest } = d, data = { ...rest, certificates: d.certificates.map(normalizeCert), testedAt: null, updatedBy: actor().userId };
    await this.db.tx(async (tx, log) => {
      await lock(tx, LOCKS.sso);
      const cur = await tx.ssoConfig.findFirst({ where: { status: 'DRAFT' } });
      if ((cur?.version ?? 0) !== version) throw conflict();
      const c = cur ? await tx.ssoConfig.update({ where: { id: cur.id }, data: { ...data, version: { increment: 1 } } }) : await tx.ssoConfig.create({ data: { ...data, version: 1 } });
      const v = (x: typeof c) => ({ idpIssuer: x.idpIssuer, loginUrl: x.loginUrl, logoutUrl: x.logoutUrl, tenantId: x.tenantId, claims: x.claims, certificates: x.certificates.map((k) => certInfo(k).fingerprint) });
      log({ module: 'admin', action: 'sso_draft_saved', entityType: 'sso_config', entityId: c.id, ...diff(cur ? v(cur) : null, v(c)), severity: 8 });
    });
  }
  async testSso() {
    const c = await this.db.client.ssoConfig.findFirst({ where: { status: 'DRAFT' } });
    if (!c) throw refuse('SSO_NO_DRAFT');
    return this.saml.start(c, 'TEST', '/', null);
  }
  async activateSso(confirmation: string): Promise<void> {
    if (confirmation !== 'ATIVAR') throw invalid([{ field: 'confirmation', code: 'INVALID' }]);
    await this.db.tx(async (tx, log) => {
      await lock(tx, LOCKS.sso); await lock(tx, LOCKS.admins);
      const d = await tx.ssoConfig.findFirst({ where: { status: 'DRAFT' } });
      if (!d) throw refuse('SSO_NO_DRAFT');
      if (!d.testedAt) throw refuse('SSO_NOT_TESTED');
      if (!(await tx.groupRole.count({ where: ADMIN_GROUP }))) throw refuse('SSO_NO_ADMIN_GROUP');
      this.saml.checkIssuer(d);
      await tx.ssoConfig.updateMany({ where: { status: 'ACTIVE' }, data: { status: 'ARCHIVED' } });
      await tx.ssoConfig.update({ where: { id: d.id }, data: { status: 'ACTIVE', activatedAt: new Date(), version: { increment: 1 } } });
      // Quem entrou pela configuração anterior entra de novo pela atual.
      await tx.session.deleteMany({ where: { kind: 'sso' } });
      log({ module: 'admin', action: 'sso_activated', entityType: 'sso_config', entityId: d.id, severity: 9 });
    });
    // A root segue como conta de emergência. Só cai se o parâmetro do servidor a desligar (ADR 0007).
    if (!(await this.sessions.rootEnabled())) await this.db.client.session.deleteMany({ where: { kind: 'root' } });
  }
  /** Só o endereço de metadados do Entra ID, por HTTPS e sem seguir redirecionamento (anti-SSRF). Em DEV, também o IdP local. */
  private metadataAllowed(url: string): void {
    const u = new URL(url), entra = u.protocol === 'https:' && u.hostname === 'login.microsoftonline.com' && !u.port;
    const dev = this.env.APP_ENV === 'DEV' && ['localhost', '127.0.0.1'].includes(u.hostname) && u.pathname.endsWith('/federationmetadata.xml');
    if (!entra && !dev) throw refuse('METADATA_URL');
  }
  async readMetadata(url: string) {
    this.metadataAllowed(url);
    let xml: string;
    try {
      const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(8_000) });
      if (!r.ok) throw new Error('status');
      const b = await r.arrayBuffer(); if (b.byteLength > 1_000_000) throw new Error('size');
      xml = Buffer.from(b).toString('utf8');
    } catch { throw refuse('METADATA_FETCH'); }
    const d = parseXml(xml), idp = d.getElementsByTagNameNS('urn:oasis:names:tc:SAML:2.0:metadata', 'IDPSSODescriptor')[0], idpIssuer = d.documentElement?.getAttribute('entityID') ?? '';
    if (!idp || !idpIssuer) throw refuse('METADATA_FETCH');
    const loc = (tag: string) => { const e = idp.getElementsByTagNameNS('urn:oasis:names:tc:SAML:2.0:metadata', tag); for (let i = 0; i < e.length; i++) if (e[i]!.getAttribute('Binding')?.endsWith('HTTP-Redirect')) return e[i]!.getAttribute('Location') ?? ''; return ''; };
    const certs: string[] = [], c = idp.getElementsByTagNameNS('http://www.w3.org/2000/09/xmldsig#', 'X509Certificate');
    for (let i = 0; i < c.length; i++) certs.push(normalizeCert(c[i]!.textContent ?? ''));
    await this.db.log({ module: 'admin', action: 'sso_metadata_read', after: { host: new URL(url).host, certificates: certs.length }, severity: 5 });
    return { idpIssuer, tenantId: /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.exec(idpIssuer)?.[0]?.toLowerCase() ?? '', loginUrl: loc('SingleSignOnService'), logoutUrl: loc('SingleLogoutService'), certificates: [...new Set(certs)].slice(0, 2) };
  }
}
