import { Inject, Injectable, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { addDays, today } from '@csd/shared';
import { PgBoss } from 'pg-boss';
import { AuditService } from '../admin/audit.service.js';
import { Db, pgOptions } from '../core/db.js';
import { ENV, type Env } from '../core/env.js';
import { CryptoService } from '../core/crypto.js';
import { errorInfo, logger } from '../core/logger.js';
import { Refusals } from '../core/refusals.js';
import { ExportService } from '../exports/export.service.js';
import { MailService } from '../mail/mail.service.js';
import { RequestsService } from '../requests/requests.service.js';
import { SiemService } from '../siem/siem.service.js';

interface ExportJob { id: string; kind: string; params: Record<string, unknown> }

@Injectable()
export class JobsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private boss: PgBoss | undefined;
  private timer: NodeJS.Timeout | undefined;
  constructor(@Inject(ENV) private readonly env: Env, @Inject(Db) private readonly db: Db, @Inject(ExportService) private readonly exports: ExportService, @Inject(AuditService) private readonly audit: AuditService,
    @Inject(Refusals) private readonly refusals: Refusals, @Inject(CryptoService) private readonly crypto: CryptoService, @Inject(SiemService) private readonly siem: SiemService,
    @Inject(RequestsService) private readonly requests: RequestsService, @Inject(MailService) private readonly mail: MailService) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.started();
    this.timer = setInterval(() => void this.refusals.flush(), 30_000); this.timer.unref();
    if (!this.env.JOBS_ENABLED) return;
    // A estrutura da fila é criada na migration: a aplicação não tem permissão de DDL.
    const boss = new PgBoss({ ...pgOptions(this.env.DATABASE_URL), schema: 'pgboss', migrate: false, createSchema: false, max: 4 });
    boss.on('error', (e: unknown) => logger.error({ err: errorInfo(e) }, 'fila de tarefas'));
    await boss.start(); this.boss = boss;
    await boss.work<ExportJob>('export', { localConcurrency: 2 }, async (jobs) => { for (const j of jobs) await this.exports.run(j.data.id, j.data.kind, j.data.params); });
    await boss.work('audit-daily', () => this.guarded('audit-daily', async () => { await this.audit.checkChain(); await this.audit.archive(addDays(today(), -1)); }));
    await boss.work('cleanup', () => this.guarded('cleanup', () => this.cleanup()));
    await boss.work('siem', () => this.guarded('siem', () => this.siem.flush()));
    await boss.work('retention', () => this.guarded('retention', () => this.requests.purgeHolders()));
    await boss.work('mail', () => this.guarded('mail', () => this.mail.run()));
    await boss.schedule('mail', '* * * * *', {}, { tz: 'America/Sao_Paulo' });
    // Uma vez por dia, de madrugada: um prazo digitado errado pode ser corrigido antes da remoção.
    await boss.schedule('retention', '45 3 * * *', {}, { tz: 'America/Sao_Paulo' });
    await boss.schedule('siem', '* * * * *', {}, { tz: 'America/Sao_Paulo' });
    await boss.schedule('audit-daily', '15 3 * * *', {}, { tz: 'America/Sao_Paulo' });
    await boss.schedule('cleanup', '*/5 * * * *', {}, { tz: 'America/Sao_Paulo' });
    this.exports.enqueue = async (id, kind, params) => { await boss.send('export', { id, kind, params } as unknown as object); };
  }
  /** Partida com o que muda a segurança: versão, ambiente, nível de log e identificador da chave. Nenhum segredo. */
  private async started(): Promise<void> {
    const now = { version: this.env.APP_VERSION, environment: this.env.APP_ENV, logLevel: this.env.LOG_LEVEL, keyId: this.crypto.keyId, breakGlass: this.env.BREAKGLASS_ENABLED };
    await this.db.tx(async (tx, log) => {
      const last = (await tx.auditEvent.findFirst({ where: { action: 'system_started' }, orderBy: { id: 'desc' }, select: { after: true } }))?.after as Partial<typeof now> | null | undefined;
      log({ module: 'system', action: 'system_started', actorType: 'system', after: now, severity: 3 });
      if (last?.version && last.version !== now.version) log({ module: 'system', action: 'version_changed', actorType: 'system', before: { version: last.version }, after: { version: now.version }, severity: 5 });
      if (last?.keyId && last.keyId !== now.keyId) log({ module: 'system', action: 'key_rotated', actorType: 'system', before: { keyId: last.keyId }, after: { keyId: now.keyId }, severity: 8 });
    });
  }
  /** Falha de tarefa em segundo plano aparece na trilha e volta para a fila. */
  private async guarded(job: string, fn: () => Promise<unknown>): Promise<void> {
    try { await fn(); } catch (e) {
      logger.error({ err: errorInfo(e), job }, 'falha na tarefa');
      await this.db.log({ module: 'system', action: 'job_failed', actorType: 'system', result: 'error', reason: errorInfo(e).type, after: { job }, severity: job === 'audit-daily' ? 8 : 6 }).catch(() => undefined);
      throw e;
    }
  }
  async cleanup(): Promise<void> {
    const now = new Date(), c = this.db.client;
    await this.exports.purge();
    await this.siem.cleanup(); await this.mail.cleanup();
    // Sessão abandonada também tem fim registrado.
    await this.db.tx(async (tx, log) => {
      const old = await tx.session.findMany({ where: { expiresAt: { lt: now } }, select: { id: true, userId: true, kind: true }, take: 500 });
      await tx.session.deleteMany({ where: { id: { in: old.map((s) => s.id) } } });
      for (const s of old) log({ module: 'auth', action: 'session_expired', reason: 'abandoned', actorUserId: s.userId, actorType: s.kind === 'root' ? 'root' : 'user', sessionRef: s.id, severity: 2 });
    });
    await c.samlRequest.deleteMany({ where: { expiresAt: { lt: new Date(now.getTime() - 3_600_000) } } });
    await c.samlAssertion.deleteMany({ where: { expiresAt: { lt: now } } });
    await c.idempotencyKey.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 86_400_000) } } });
  }
  async onApplicationShutdown(): Promise<void> {
    this.exports.enqueue = undefined; clearInterval(this.timer);
    await this.refusals.flush(true);
    await this.boss?.stop({ graceful: true, timeout: 5_000 });
    await this.db.log({ module: 'system', action: 'system_stopped', actorType: 'system', severity: 3 }).catch(() => undefined);
  }
}
