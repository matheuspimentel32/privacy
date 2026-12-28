import { Inject, Injectable } from '@nestjs/common';
import { hash, verify } from '@node-rs/argon2';
import { generateSecret, generateURI, verifySync } from 'otplib';
import QRCode from 'qrcode';
import type { Response } from 'express';
import { fold } from '@csd/shared';
import type { SessionInfo } from '../core/context.js';
import { CryptoService, randomToken } from '../core/crypto.js';
import { Db, type Tx } from '../core/db.js';
import { AppError, refuse } from '../core/errors.js';
import { SessionService } from './session.service.js';

// argon2id, acima do mínimo recomendado pela OWASP (19 MiB, 2 iterações).
const ARGON = { algorithm: 2, memoryCost: 65_536, timeCost: 3, parallelism: 1 } as const;
const MAX_FAILURES = 5, LOCK_MINUTES = 15;
const COMMON = ['password', 'senha', 'qwerty', 'asdfgh', '123456', 'abcdef', 'admin', 'welcome', 'bemvindo', 'mudar', 'trocar', 'letmein', 'iloveyou', 'brasil'];
export function weakPassword(p: string): boolean {
  const s = fold(p).replace(/\s/g, '');
  if (p.length < 14 || new Set(p).size < 6) return true;
  if (['root', 'csdprivacy', 'csd-privacy', 'csdbr'].some((x) => s.includes(x))) return true;
  // Sobra pouca coisa depois de retirar termos comuns: a senha é previsível.
  return COMMON.reduce((a, w) => a.replaceAll(w, ''), s).length < 10;
}
export async function resetRoot(tx: Tx): Promise<string> {
  const password = randomToken(18);
  const data = { passwordHash: await hash(password, ARGON), mustChange: true, totpSecret: null, totpLastStep: null, failures: 0, lockedUntil: null };
  await tx.rootAccount.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data });
  await tx.session.deleteMany({ where: { kind: 'root' } });
  return password;
}

@Injectable()
export class RootService {
  constructor(@Inject(Db) private readonly db: Db, @Inject(CryptoService) private readonly crypto: CryptoService, @Inject(SessionService) private readonly sessions: SessionService) {}

  private event(action: string, result: 'success' | 'denied' = 'success', reason?: string) {
    return { module: 'auth' as const, action, actorType: 'root' as const, actorUserId: null, authMethod: 'break_glass', result, severity: 9, ...(reason ? { reason } : {}), ...(result === 'denied' ? { httpStatus: 401 } : {}) };
  }
  private async check(password: string): Promise<{ ok: boolean; locked: boolean }> {
    const r = await this.db.client.rootAccount.findUnique({ where: { id: 1 } });
    // Mesmo custo com ou sem conta criada.
    if (!r) { await hash(password, ARGON); return { ok: false, locked: false }; }
    const ok = await verify(r.passwordHash, password).catch(() => false);
    if (r.lockedUntil && r.lockedUntil > new Date()) return { ok: false, locked: true };
    return { ok, locked: false };
  }
  private async failed(action: string): Promise<never> {
    await this.db.tx(async (tx, log) => {
      const [r] = await tx.$queryRaw<{ failures: number }[]>`UPDATE root_account SET failures = failures + 1 WHERE id = 1 RETURNING failures`;
      const locks = (r?.failures ?? 0) >= MAX_FAILURES;
      if (locks) await tx.rootAccount.update({ where: { id: 1 }, data: { failures: 0, lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60_000) } });
      log(this.event(action, 'denied', locks ? 'locked' : 'credentials'));
    });
    throw new AppError('LOGIN_INVALID', 401);
  }
  /** Cada código vale uma vez: guarda o último intervalo aceito. */
  private async useCode(tx: Tx, code: string): Promise<boolean> {
    const [r] = await tx.$queryRaw<{ totp_secret: string | null; totp_last_step: bigint | null }[]>`SELECT totp_secret, totp_last_step FROM root_account WHERE id = 1 FOR UPDATE`;
    if (!r?.totp_secret || !/^\d{6}$/.test(code)) return false;
    const v = verifySync({ secret: this.crypto.decrypt(r.totp_secret, 'totp'), token: code, epochTolerance: 30, ...(r.totp_last_step !== null ? { afterTimeStep: Number(r.totp_last_step) } : {}) });
    if (!v.valid || !('timeStep' in v)) return false;
    await tx.rootAccount.update({ where: { id: 1 }, data: { totpLastStep: BigInt(v.timeStep) } });
    return true;
  }

  async login(d: { username: string; password: string; code?: string | undefined }, res: Response): Promise<{ stage: string }> {
    if (!(await this.sessions.rootEnabled())) { await this.db.log(this.event('root_login', 'denied', 'disabled')); throw new AppError('LOGIN_INVALID', 401); }
    const c = await this.check(d.password);
    if (c.locked) { await this.db.log(this.event('root_login', 'denied', 'locked')); throw new AppError('LOGIN_INVALID', 401); }
    if (!c.ok || d.username !== 'root') return this.failed('root_login');
    const r = await this.db.client.rootAccount.findUniqueOrThrow({ where: { id: 1 } });
    const stage = r.mustChange ? 'PASSWORD' : r.totpSecret && r.totpLastStep !== null ? 'READY' : 'TOTP';
    // Senha certa sem o código: quem errou o segundo fator também precisa aparecer na trilha.
    if (stage === 'READY' && !d.code) { await this.db.log(this.event('root_login', 'denied', 'code_required')); throw new AppError('CODE_REQUIRED', 401); }
    const done = await this.db.tx(async (tx, log) => {
      if (stage === 'READY' && !(await this.useCode(tx, d.code!))) return false;
      await tx.rootAccount.update({ where: { id: 1 }, data: { failures: 0, lockedUntil: null } });
      const id = await this.sessions.create(tx, res, { kind: 'root', stage, reauthAt: stage === 'READY' ? new Date() : null });
      log({ ...this.event('root_login'), sessionRef: id });
      return true;
    });
    if (!done) return this.failed('root_login');
    return { stage };
  }
  async changePassword(password: string, session: SessionInfo): Promise<void> {
    if (weakPassword(password) || (await this.check(password)).ok) throw refuse('PASSWORD_WEAK');
    const passwordHash = await hash(password, ARGON);
    await this.db.tx(async (tx, log) => {
      await tx.rootAccount.update({ where: { id: 1 }, data: { passwordHash, mustChange: false } });
      await tx.session.update({ where: { id: session.id }, data: { stage: 'TOTP' } });
      log(this.event('root_password_changed'));
    });
  }
  async setupTotp(): Promise<{ qr: string; secret: string }> {
    const secret = generateSecret();
    await this.db.client.rootAccount.update({ where: { id: 1 }, data: { totpSecret: this.crypto.encrypt(secret, 'totp'), totpLastStep: null } });
    return { secret, qr: await QRCode.toDataURL(generateURI({ issuer: 'CSD Privacy', label: 'root', secret }), { margin: 1, width: 220 }) };
  }
  async confirmTotp(code: string, session: SessionInfo): Promise<void> {
    const ok = await this.db.tx(async (tx, log) => {
      if (!(await this.useCode(tx, code))) { log({ ...this.event('root_totp_enrolled', 'denied', 'code'), httpStatus: 422 }); return false; }
      await tx.session.update({ where: { id: session.id }, data: { stage: 'READY', reauthAt: new Date() } });
      log(this.event('root_totp_enrolled'));
      return true;
    });
    if (!ok) throw refuse('CODE_INVALID');
  }
  async reauth(d: { password: string; code: string }, session: SessionInfo): Promise<void> {
    if (!(await this.check(d.password)).ok) return this.failed('reauth');
    const ok = await this.db.tx(async (tx, log) => {
      if (!(await this.useCode(tx, d.code))) return false;
      await tx.session.update({ where: { id: session.id }, data: { reauthAt: new Date() } });
      log(this.event('reauth'));
      return true;
    });
    if (!ok) return this.failed('reauth');
  }
}
