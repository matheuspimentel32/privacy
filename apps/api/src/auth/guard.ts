import { applyDecorators, type CanActivate, type ExecutionContext, Inject, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Capability, ModuleKey } from '@csd/shared';
import type { Request } from 'express';
import { ctx } from '../core/context.js';
import { safeEqual } from '../core/crypto.js';
import { Db } from '../core/db.js';
import { ENV, type Env } from '../core/env.js';
import { AppError, notFound } from '../core/errors.js';
import { Params } from '../core/params.js';
import { SessionService } from './session.service.js';

export interface Rule {
  kind: 'public' | 'session' | 'rootStage' | 'module';
  modules?: ModuleKey[]; level?: 1 | 2; cap?: Capability; stage?: string; reauth?: boolean;
  /** Rota que muda dados sem token CSRF: só entrada da root (checa Origin) e ACS (assinatura e uso único). */
  csrf?: 'origin' | 'none';
}
export const RULE = 'csd:rule', REAUTH = 'csd:reauth';
const rule = (r: Rule) => SetMetadata(RULE, r);
export const Public = (csrf?: 'origin' | 'none') => rule({ kind: 'public', ...(csrf ? { csrf } : {}) });
export const AnySession = () => rule({ kind: 'session' });
export const RootStage = (stage: string) => rule({ kind: 'rootStage', stage });
export const CanView = (...modules: ModuleKey[]) => rule({ kind: 'module', modules, level: 1 });
export const CanEdit = (module: ModuleKey) => rule({ kind: 'module', modules: [module], level: 2 });
export const CanDo = (module: ModuleKey, cap: Capability) => rule({ kind: 'module', modules: [module], level: 1, cap });
export const Reauth = () => applyDecorators(SetMetadata(REAUTH, true));

/** Limite por pessoa e por endereço, em memória de cada instância. */
class Buckets {
  private readonly m = new Map<string, { n: number; reset: number }>();
  hit(key: string, max: number, windowMs = 60_000): boolean {
    const now = Date.now(), b = this.m.get(key);
    if (!b || b.reset < now) { if (this.m.size > 50_000) this.m.clear(); this.m.set(key, { n: 1, reset: now + windowMs }); return true; }
    return ++b.n <= max;
  }
  clear(): void { this.m.clear(); }
}
export const buckets = new Buckets();

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector, @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(Db) private readonly db: Db, @Inject(Params) private readonly params: Params, @Inject(ENV) private readonly env: Env) {}

  async canActivate(ec: ExecutionContext): Promise<boolean> {
    const req = ec.switchToHttp().getRequest<Request>(), c = ctx()!;
    const r = this.reflector.getAllAndOverride<Rule | undefined>(RULE, [ec.getHandler(), ec.getClass()]);
    const reauth = this.reflector.getAllAndOverride<boolean | undefined>(REAUTH, [ec.getHandler(), ec.getClass()]);
    const p = await this.params.get('security');
    if (!buckets.hit(`ip:${c.ip}`, p.requestsPerMinute * 2)) throw new AppError('RATE_LIMITED', 429);
    // Negar por padrão: rota sem regra não responde.
    if (!r) throw notFound();
    const unsafe = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    if (unsafe && r.csrf !== 'none') await this.checkOrigin(req);
    if (r.kind === 'public') return true;

    const st = await this.sessions.resolve(req.headers.cookie);
    if (!st.ok) {
      if (st.reason === 'REVALIDATE') throw new AppError('REVALIDATE_REQUIRED', 401);
      if (st.session) {
        await this.sessions.destroy(st.session.id);
        await this.db.log({ module: 'auth', action: st.reason === 'EXPIRED' ? 'session_expired' : 'session_revoked', actorUserId: st.session.userId, actorType: st.session.kind === 'root' ? 'root' : 'user', sessionRef: st.session.id, severity: 3, httpStatus: 401 });
      }
      throw new AppError(st.session ? 'SESSION_EXPIRED' : 'UNAUTHENTICATED', 401);
    }
    c.session = st.session; c.access = st.access;
    if (!buckets.hit(`s:${st.session.userId ?? 'root'}`, p.requestsPerMinute)) throw new AppError('RATE_LIMITED', 429);
    if (unsafe && !safeEqual(String(req.headers['x-csrf-token'] ?? ''), st.session.csrfToken)) {
      await this.db.log({ module: 'auth', action: 'csrf_failure', result: 'denied', reason: 'token', severity: 7, httpStatus: 403 });
      throw new AppError('CSRF', 403);
    }
    if (st.session.stage !== 'READY') {
      if (r.kind === 'rootStage' ? r.stage === st.session.stage : r.kind === 'session') return true;
      throw new AppError('ROOT_SETUP_REQUIRED', 403);
    }
    if (r.kind === 'rootStage') throw notFound();
    if (r.kind === 'module') {
      const ok = r.modules!.some((m) => st.access.levels[m] >= r.level!) && (!r.cap || st.access.caps[r.cap]);
      if (!ok) await this.deny();
    }
    if (reauth && (!st.session.reauthAt || Date.now() - st.session.reauthAt.getTime() > p.reauthMinutes * 60_000)) throw new AppError('REAUTH_REQUIRED', 403);
    return true;
  }
  /** Para a pessoa, igual a um endereço inexistente. Na trilha, acesso negado. */
  private async deny(): Promise<never> {
    await this.db.log({ module: 'auth', action: 'access_denied', result: 'denied', severity: 5, httpStatus: 404 });
    throw notFound();
  }
  private async checkOrigin(req: Request): Promise<void> {
    const o = req.headers.origin, site = req.headers['sec-fetch-site'];
    if ((o && o !== new URL(this.env.APP_BASE_URL).origin) || (typeof site === 'string' && !['same-origin', 'none'].includes(site))) {
      await this.db.log({ module: 'auth', action: 'csrf_failure', result: 'denied', reason: 'origin', severity: 7, httpStatus: 403 });
      throw new AppError('CSRF', 403);
    }
  }
}
