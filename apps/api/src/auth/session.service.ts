import { Inject, Injectable } from '@nestjs/common';
import type { Response } from 'express';
import { CryptoService, randomToken } from '../core/crypto.js';
import { Db, type Tx } from '../core/db.js';
import { ENV, type Env } from '../core/env.js';
import { Params } from '../core/params.js';
import type { SessionInfo } from '../core/context.js';
import { computeAccess, rootAccess, type Access } from './access.js';

export const SESSION_COOKIE = '__Host-csd_session';
export const SAML_COOKIE = '__Host-csd_saml';
const ROOT_MINUTES = 15;

export function readCookie(header: string | undefined, name: string): string | null {
  for (const part of (header ?? '').split(';')) { const i = part.indexOf('='); if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim() || null; }
  return null;
}
/** Cookie temporário do pedido SAML: o retorno do Entra ID é um POST de outro site. */
export const samlCookie = (res: Response, value: string): void => { res.cookie(SAML_COOKIE, value, { httpOnly: true, secure: true, sameSite: 'none', path: '/', maxAge: 10 * 60_000 }); };
export type SessionState = { ok: true; session: SessionInfo; access: Access } | { ok: false; reason: 'NONE' | 'EXPIRED' | 'REVALIDATE' | 'INACTIVE'; session?: SessionInfo };

@Injectable()
export class SessionService {
  constructor(@Inject(Db) private readonly db: Db, @Inject(CryptoService) private readonly crypto: CryptoService, @Inject(Params) private readonly params: Params, @Inject(ENV) private readonly env: Env) {}

  async create(tx: Tx, res: Response, d: { kind: 'sso' | 'root'; userId?: number; groups?: string[]; nameId?: string | null; sessionIndex?: string | null; stage?: string; reauthAt?: Date | null }): Promise<string> {
    const token = randomToken(), p = await this.params.get('security', tx), minutes = d.kind === 'root' ? ROOT_MINUTES : p.absoluteMinutes;
    const id = this.crypto.tokenHash(token);
    await tx.session.create({ data: {
      id, kind: d.kind, userId: d.userId ?? null, groups: d.groups ?? [], nameId: d.nameId ?? null, sessionIndex: d.sessionIndex ?? null, stage: d.stage ?? 'READY',
      csrfToken: randomToken(), expiresAt: new Date(Date.now() + minutes * 60_000), reauthAt: d.reauthAt ?? null,
    } });
    res.cookie(SESSION_COOKIE, token, { httpOnly: true, secure: true, sameSite: 'strict', path: '/' });
    return id;
  }
  clear(res: Response): void { res.clearCookie(SESSION_COOKIE, { httpOnly: true, secure: true, sameSite: 'strict', path: '/' }); }

  /** Permissões relidas do banco a cada requisição. */
  async access(groups: string[], tx: Tx = this.db.client): Promise<Access> {
    if (!groups.length) return computeAccess([], []);
    const [roles, deps] = await Promise.all([
      tx.role.findMany({ where: { groups: { some: { objectId: { in: groups } } } }, include: { permissions: true }, orderBy: { id: 'asc' } }),
      tx.groupDepartment.findMany({ where: { objectId: { in: groups } }, select: { departmentId: true } }),
    ]);
    return computeAccess(roles, deps.map((d) => d.departmentId));
  }
  /** Pessoas ativas e o que cada uma pode fazer, pelos grupos da última entrada. Quem nunca entrou não aparece. */
  async everyone(tx: Tx = this.db.client): Promise<{ id: number; access: Access }[]> {
    const [users, roles, deps] = await Promise.all([
      tx.appUser.findMany({ where: { active: true, deletedAt: null }, select: { id: true, groups: true } }), tx.role.findMany({ include: { permissions: true, groups: { select: { objectId: true } } } }), tx.groupDepartment.findMany({ select: { objectId: true, departmentId: true } }),
    ]);
    return users.map((u) => ({ id: u.id, access: computeAccess(roles.filter((r) => r.groups.some((g) => u.groups.includes(g.objectId))), deps.filter((d) => u.groups.includes(d.objectId)).map((d) => d.departmentId)) }));
  }
  async rootEnabled(): Promise<boolean> {
    return this.env.BREAKGLASS_ENABLED || (await this.db.client.ssoConfig.count({ where: { status: 'ACTIVE' } })) === 0;
  }

  async resolve(cookieHeader: string | undefined): Promise<SessionState> {
    const token = readCookie(cookieHeader, SESSION_COOKIE);
    if (!token || token.length > 100) return { ok: false, reason: 'NONE' };
    const s = await this.db.client.session.findUnique({ where: { id: this.crypto.tokenHash(token) }, include: { user: true } });
    if (!s) return { ok: false, reason: 'NONE' };
    const session: SessionInfo = {
      id: s.id, kind: s.kind as 'sso' | 'root', stage: s.stage, csrfToken: s.csrfToken, userId: s.userId, userName: s.user?.name ?? null, createdAt: s.createdAt, expiresAt: s.expiresAt,
      validatedAt: s.validatedAt, reauthAt: s.reauthAt, nameId: s.nameId, sessionIndex: s.sessionIndex, groups: s.groups,
    };
    const p = await this.params.get('security'), now = Date.now();
    const idle = s.kind === 'root' ? ROOT_MINUTES : p.idleMinutes;
    if (s.expiresAt.getTime() <= now || now - s.lastSeenAt.getTime() > idle * 60_000) return { ok: false, reason: 'EXPIRED', session };
    if (s.kind === 'root') {
      if (!(await this.rootEnabled())) return { ok: false, reason: 'INACTIVE', session };
      await this.touch(s.id, s.lastSeenAt);
      return { ok: true, session, access: rootAccess() };
    }
    if (!s.user?.active || s.user.deletedAt) return { ok: false, reason: 'INACTIVE', session };
    if (now - s.validatedAt.getTime() > p.revalidateMinutes * 60_000) return { ok: false, reason: 'REVALIDATE', session };
    const access = await this.access(s.groups);
    if (!access.roleIds.length) return { ok: false, reason: 'INACTIVE', session };
    await this.touch(s.id, s.lastSeenAt);
    return { ok: true, session, access };
  }
  private async touch(id: string, last: Date): Promise<void> {
    if (Date.now() - last.getTime() > 15_000) await this.db.client.session.updateMany({ where: { id }, data: { lastSeenAt: new Date() } });
  }
  async destroy(id: string): Promise<void> { await this.db.client.session.deleteMany({ where: { id } }); }
}
