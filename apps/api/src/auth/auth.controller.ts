import { Body, Controller, Get, HttpCode, Inject, Post, Query, Req, Res } from '@nestjs/common';
import { rootCode, rootLogin, rootPassword, rootReauth } from '@csd/shared';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import { actor } from '../core/context.js';
import { Db } from '../core/db.js';
import { ENV, type Env } from '../core/env.js';
import { AppError } from '../core/errors.js';
import { zod } from '../core/http.js';
import { Params } from '../core/params.js';
import { AnySession, buckets, Public, RootStage } from './guard.js';
import { RootService } from './root.service.js';
import { SamlService } from './saml.service.js';
import { readCookie, SAML_COOKIE, samlCookie, SessionService } from './session.service.js';

/** Só endereço interno. Evita redirecionamento aberto. */
export function safeReturn(v: unknown, base: string): string {
  if (typeof v !== 'string' || v.length > 500 || !/^\/(?![/\\])[\x21-\x7e]*$/.test(v) || v.includes('\\')) return '/';
  try { const u = new URL(v, base); return u.origin === new URL(base).origin && !u.pathname.startsWith('/api/') ? u.pathname + u.search : '/'; } catch { return '/'; }
}
/** Marca, ou desmarca, no endereço de origem que a identidade não foi confirmada. */
const withError = (path: string, code: string | null): string => { const u = new URL(path, 'http://x'); u.searchParams.delete('erro'); if (code) u.searchParams.set('erro', code); return u.pathname + u.search; };
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

@Controller('auth')
export class AuthController {
  constructor(@Inject(Db) private readonly db: Db, @Inject(SamlService) private readonly saml: SamlService, @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(RootService) private readonly root: RootService, @Inject(Params) private readonly params: Params, @Inject(ENV) private readonly env: Env) {}

  @Get('options') @Public()
  async options() { return { sso: !!(await this.saml.active()), root: await this.sessions.rootEnabled(), environment: this.env.APP_ENV }; }

  @Get('saml/metadata') @Public()
  metadata(@Res() res: Response): void { res.type('application/samlmetadata+xml').send(this.saml.metadata()); }


  @Get('login') @Public()
  async login(@Query('returnTo') returnTo: string, @Req() req: Request, @Res() res: Response): Promise<void> {
    const config = await this.saml.active();
    if (!config) { res.redirect('/entrar?erro=SSO_OFF'); return; }
    // Na revalidação, a sessão anterior é substituída pela nova.
    const st = await this.sessions.resolve(req.headers.cookie);
    const old = 'session' in st && st.session?.kind === 'sso' ? st.session.id : null;
    const s = await this.saml.start(config, 'LOGIN', safeReturn(returnTo, this.env.APP_BASE_URL), old);
    samlCookie(res, s.browser); res.redirect(s.url);
  }
  @Get('reauth') @AnySession()
  async reauth(@Query('returnTo') returnTo: string, @Res() res: Response): Promise<void> {
    const { session } = actor(), config = await this.saml.active(), back = withError(safeReturn(returnTo, this.env.APP_BASE_URL), null);
    if (session.kind === 'root' || !config) { res.redirect(back); return; }
    const s = await this.saml.start(config, 'REAUTH', back, session.id);
    samlCookie(res, s.browser); res.redirect(s.url);
  }

  /** Retorno do Entra ID, por POST de outro site. Protegido por assinatura, InResponseTo e uso único. */
  @Post('saml/acs') @HttpCode(200) @Public('none')
  async acs(@Body() body: { SAMLResponse?: unknown }, @Req() req: Request, @Res() res: Response): Promise<void> {
    if (!buckets.hit(`acs:${req.ip}`, 60)) throw new AppError('RATE_LIMITED', 429);
    const back = (path: string): void => {
      res.clearCookie(SAML_COOKIE, { httpOnly: true, secure: true, sameSite: 'none', path: '/' });
      res.setHeader('Cache-Control', 'no-store');
      // Página intermediária: a navegação seguinte parte do próprio site e leva o cookie Strict.
      res.type('html').send(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${esc(path)}"><title>CSD Privacy</title></head><body><p><a href="${esc(path)}">Continuar</a></p></body></html>`);
    };
    const refuse = async (action: string, reason: string, code: string, userId: number | null = null, to = '/entrar'): Promise<void> => {
      await this.db.log({ module: 'auth', action, result: 'denied', reason, severity: 6, actorUserId: userId, authMethod: 'saml' });
      back(withError(to, code));
    };
    let r: Awaited<ReturnType<SamlService['finish']>>;
    try { r = await this.saml.finish(typeof body?.SAMLResponse === 'string' ? body.SAMLResponse : '', readCookie(req.headers.cookie, SAML_COOKIE)); } catch (e) {
      if (!(e instanceof AppError)) throw e;
      return refuse('login_failure', String((e.details as { reason?: string } | undefined)?.reason ?? e.code), 'SAML_INVALID');
    }
    const { identity: who, request } = r;
    if (request.purpose === 'TEST') {
      await this.db.tx(async (tx, log) => {
        const complete = !!(who.name && who.email && who.groups.length);
        await tx.ssoConfig.updateMany({ where: { id: r.config.id, status: 'DRAFT', version: r.config.version }, data: { testedAt: complete ? new Date() : null } });
        log({ module: 'admin', action: 'sso_tested', entityType: 'sso_config', entityId: r.config.id, result: complete ? 'success' : 'denied', severity: 8, ...(complete ? {} : { reason: 'claims' }) });
      });
      return back(`/administracao/autenticacao?teste=${who.name && who.email && who.groups.length ? 'ok' : 'claims'}`);
    }
    const existing = await this.db.client.appUser.findUnique({ where: { objectId: who.objectId } });
    if (request.purpose === 'REAUTH') {
      const s = request.sessionId ? await this.db.client.session.findUnique({ where: { id: request.sessionId } }) : null;
      const window = (await this.params.get('security')).reauthMinutes * 60_000;
      if (!s || !existing || s.userId !== existing.id || who.authnInstant.getTime() < request.createdAt.getTime() - 120_000 || Date.now() - who.authnInstant.getTime() > window) return refuse('reauth', 'person_or_instant', 'REAUTH_FAILED', existing?.id ?? null, s ? request.returnTo : '/entrar');
      await this.db.tx(async (tx, log) => {
        await tx.session.update({ where: { id: s.id }, data: { reauthAt: new Date() } });
        log({ module: 'auth', action: 'reauth', actorUserId: existing.id, actorType: 'user', authMethod: 'saml', sessionRef: s.id, severity: 5 });
      });
      return back(request.returnTo);
    }
    if (request.sessionId) await this.sessions.destroy(request.sessionId);
    if (existing && (!existing.active || existing.deletedAt)) return refuse('login_failure', 'inactive', 'NO_ACCESS', existing.id);
    const access = await this.sessions.access(who.groups);
    if (!access.roleIds.length) return refuse('login_failure', who.groups.length ? 'no_group' : 'no_groups_claim', 'NO_ACCESS', existing?.id ?? null);
    await this.db.tx(async (tx, log) => {
      const data = { name: who.name || null, email: who.email || null, lastLoginAt: new Date() };
      const user = await tx.appUser.upsert({ where: { objectId: who.objectId }, create: { objectId: who.objectId, ...data }, update: data });
      const id = await this.sessions.create(tx, res, { kind: 'sso', userId: user.id, groups: who.groups, nameId: who.nameId, sessionIndex: who.sessionIndex });
      log({ module: 'auth', action: request.sessionId ? 'session_revalidated' : 'login', actorUserId: user.id, actorType: 'user', actorRoles: access.roleNames, authMethod: 'saml', sessionRef: id, severity: 3 });
    });
    back(request.returnTo);
  }

  @Get('me') @AnySession()
  async me() {
    const { session: s, access: a } = actor(), p = await this.params.get('security');
    const departments = a.departmentIds.length ? await this.db.client.department.findMany({ where: { id: { in: a.departmentIds } }, select: { id: true, name: true }, orderBy: { name: 'asc' } }) : [];
    return {
      kind: s.kind, stage: s.stage, userId: s.userId, name: s.userName ?? (s.kind === 'root' ? 'root' : ''), csrfToken: s.csrfToken, environment: this.env.APP_ENV,
      roles: a.roleNames, departments, levels: a.levels, caps: a.caps, allDepartments: a.view.inventory === 'all',
      session: { idleMinutes: s.kind === 'root' ? 15 : p.idleMinutes, expiresAt: s.expiresAt, revalidateAt: s.kind === 'root' ? null : new Date(s.validatedAt.getTime() + p.revalidateMinutes * 60_000), reauthUntil: s.reauthAt ? new Date(s.reauthAt.getTime() + p.reauthMinutes * 60_000) : null },
    };
  }
  @Post('logout') @HttpCode(200) @AnySession()
  async logout(@Res({ passthrough: true }) res: Response) {
    const { session } = actor();
    const url = session.kind === 'sso' ? await this.saml.logoutUrl(session).catch(() => null) : null;
    await this.db.tx(async (tx, log) => { await tx.session.deleteMany({ where: { id: session.id } }); log({ module: 'auth', action: 'logout', severity: 2 }); });
    this.sessions.clear(res);
    return { redirect: url ?? '/entrar?saiu=1' };
  }

  /* ---------- Conta root ---------- */
  @Post('root/login') @HttpCode(200) @Public('origin')
  async rootLogin(@Body(zod(rootLogin)) d: z.infer<typeof rootLogin>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    if (!buckets.hit(`root:${req.ip}`, 10)) throw new AppError('RATE_LIMITED', 429);
    return this.root.login(d, res);
  }
  @Post('root/password') @HttpCode(200) @RootStage('PASSWORD')
  async rootPassword(@Body(zod(rootPassword)) d: z.infer<typeof rootPassword>) { await this.root.changePassword(d.password, actor().session); return { stage: 'TOTP' }; }
  @Post('root/totp/setup') @HttpCode(200) @RootStage('TOTP')
  totpSetup() { return this.root.setupTotp(); }
  @Post('root/totp') @HttpCode(200) @RootStage('TOTP')
  async totp(@Body(zod(rootCode)) d: z.infer<typeof rootCode>) { await this.root.confirmTotp(d.code, actor().session); return { stage: 'READY' }; }
  @Post('root/reauth') @HttpCode(200) @AnySession()
  async rootReauth(@Body(zod(rootReauth)) d: z.infer<typeof rootReauth>) {
    const { session } = actor();
    if (session.kind !== 'root' || session.stage !== 'READY') throw new AppError('NOT_FOUND', 404);
    await this.root.reauth(d, session); return { ok: true };
  }
}
