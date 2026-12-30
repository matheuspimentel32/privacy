import { readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { appendEvents, type AuditInput, origin } from './audit.js';
import { ctx } from './context.js';
import { AppError, conflict } from './errors.js';
import { ENV, type Env } from './env.js';

export type Tx = Prisma.TransactionClient;
export { Prisma };

/** sslmode=verify-full: certificado e nome do servidor conferidos, com a CA informada em PGSSLROOTCERT. */
export function pgOptions(url: string) {
  const u = new URL(url), mode = u.searchParams.get('sslmode'), ca = u.searchParams.get('sslrootcert') ?? process.env.PGSSLROOTCERT;
  u.searchParams.delete('sslmode'); u.searchParams.delete('sslrootcert');
  return {
    connectionString: u.toString(),
    ...(mode === 'verify-full' ? { ssl: { rejectUnauthorized: true, ...(ca ? { ca: readFileSync(ca, 'utf8') } : {}) } } : {}),
  };
}

@Injectable()
export class Db implements OnModuleDestroy {
  readonly client: PrismaClient;
  constructor(@Inject(ENV) env: Env) {
    origin.version = env.APP_VERSION; origin.host = hostname().slice(0, 100);
    this.client = new PrismaClient({ adapter: new PrismaPg({ ...pgOptions(env.DATABASE_URL), max: 15, statement_timeout: 30_000, connectionTimeoutMillis: 10_000 }), log: [] });
  }
  async onModuleDestroy(): Promise<void> { await this.client.$disconnect(); }

  /**
   * Ação e evento na mesma transação: sem trilha, a ação não é concluída.
   * Os eventos são gravados no fim, para que a trava da cadeia dure pouco e não cause impasse.
   */
  async tx<T>(fn: (tx: Tx, log: (e: AuditInput) => void) => Promise<T>, timeout = 20_000): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        let refused = false;
        const out = await this.client.$transaction(async (tx) => {
          const events: AuditInput[] = [];
          const r = await fn(tx, (e) => void events.push(e));
          await appendEvents(tx, events);
          refused = events.some((e) => (e.result ?? 'success') !== 'success');
          return r;
        }, { timeout, maxWait: 10_000 });
        const c = ctx(); if (refused && c) c.recorded = true;
        return out;
      } catch (e) {
        if (e instanceof AppError) throw e;
        if (attempt < 2 && isRetryable(e)) continue;
        if (isUnique(e)) throw new AppError('DUPLICATE', 409);
        throw e;
      }
    }
  }
  /** Evento sem ação associada (acesso negado, consulta, falha de entrada). */
  async log(...events: AuditInput[]): Promise<void> { await this.tx(async (_, log) => events.forEach(log)); }

  /** Leitura de registro sensível: o conteúdo só sai depois de o evento ser gravado. */
  async seen<T>(read: Promise<T>, e: AuditInput | ((r: T) => AuditInput)): Promise<T> {
    const r = await read; await this.log({ severity: 2, ...(typeof e === 'function' ? e(r) : e) }); return r;
  }

  /** Repetição do mesmo envio devolve o primeiro resultado, sem gravar de novo. */
  async once<T extends Prisma.InputJsonValue>(key: string | undefined, userId: number | null, fn: (tx: Tx, log: (e: AuditInput) => void) => Promise<T>): Promise<T> {
    if (!key) return this.tx(fn);
    if (!/^[\w-]{8,64}$/.test(key)) throw new AppError('VALIDATION', 422, [{ field: 'idempotencyKey', code: 'INVALID' }]);
    const k = `${userId ?? 'root'}:${key}`;
    return this.tx(async (tx, log) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${k}, 0))`;
      const done = await tx.idempotencyKey.findUnique({ where: { key: k } });
      if (done) return done.result as T;
      const r = await fn(tx, log);
      await tx.idempotencyKey.create({ data: { key: k, result: r } });
      return r;
    });
  }
}
const pgCode = (e: unknown): string => {
  const x = e as { code?: string; meta?: { driverAdapterError?: { cause?: { originalCode?: string; code?: string } } } };
  return x?.meta?.driverAdapterError?.cause?.originalCode ?? x?.code ?? '';
};
export const isUnique = (e: unknown): boolean => (e as { code?: string })?.code === 'P2002' || pgCode(e) === '23505';
const isRetryable = (e: unknown): boolean => ['P2034', '40P01', '40001'].includes((e as { code?: string })?.code ?? '') || ['40P01', '40001'].includes(pgCode(e));
/** Controle otimista: nenhuma linha alterada significa que outra pessoa alterou antes. */
export function mustChange(r: { count: number }): void { if (r.count !== 1) throw conflict(); }
/** Travas por assunto, para checagens que envolvem mais de uma linha. */
export const LOCKS = { audit: 746_100, admins: 746_101, matrix: 746_102, options: 746_103, sso: 746_104, siem: 746_105, mail: 746_106 } as const;
export const lock = (tx: Tx, id: number) => tx.$executeRaw`SELECT pg_advisory_xact_lock(${id}::bigint)`;
