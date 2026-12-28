import { Inject, Injectable, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { addDays, today } from '@csd/shared';
import { PgBoss } from 'pg-boss';
import { AuditService } from '../admin/audit.service.js';
import { Db, pgOptions } from '../core/db.js';
import { ENV, type Env } from '../core/env.js';
import { ErrorFilter } from '../core/http.js';
import { errorInfo, logger } from '../core/logger.js';
import { ExportService } from '../exports/export.service.js';

interface ExportJob { id: string; kind: string; params: Record<string, unknown> }

@Injectable()
export class JobsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private boss: PgBoss | undefined;
  constructor(@Inject(ENV) private readonly env: Env, @Inject(Db) private readonly db: Db, @Inject(ExportService) private readonly exports: ExportService, @Inject(AuditService) private readonly audit: AuditService) {}

  async onApplicationBootstrap(): Promise<void> {
    ErrorFilter.onInternal = (e) => this.db.log({ module: 'system', action: 'internal_error', result: 'error', reason: errorInfo(e).type, severity: 6 });
    await this.db.log({ module: 'system', action: 'system_started', actorType: 'system', severity: 3 });
    if (!this.env.JOBS_ENABLED) return;
    // A estrutura da fila é criada na migration: a aplicação não tem permissão de DDL.
    const boss = new PgBoss({ ...pgOptions(this.env.DATABASE_URL), schema: 'pgboss', migrate: false, createSchema: false, max: 4 });
    boss.on('error', (e: unknown) => logger.error({ err: errorInfo(e) }, 'fila de tarefas'));
    await boss.start(); this.boss = boss;
    await boss.work<ExportJob>('export', { localConcurrency: 2 }, async (jobs) => { for (const j of jobs) await this.exports.run(j.data.id, j.data.kind, j.data.params); });
    await boss.work('audit-daily', async () => { await this.audit.checkChain(); await this.audit.archive(addDays(today(), -1)); });
    await boss.work('cleanup', async () => this.cleanup());
    await boss.schedule('audit-daily', '15 3 * * *', {}, { tz: 'America/Sao_Paulo' });
    await boss.schedule('cleanup', '*/5 * * * *', {}, { tz: 'America/Sao_Paulo' });
    this.exports.enqueue = async (id, kind, params) => { await boss.send('export', { id, kind, params } as unknown as object); };
  }
  async cleanup(): Promise<void> {
    const now = new Date(), c = this.db.client;
    await this.exports.purge();
    await c.session.deleteMany({ where: { expiresAt: { lt: now } } });
    await c.samlRequest.deleteMany({ where: { expiresAt: { lt: new Date(now.getTime() - 3_600_000) } } });
    await c.samlAssertion.deleteMany({ where: { expiresAt: { lt: now } } });
    await c.idempotencyKey.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 86_400_000) } } });
  }
  async onApplicationShutdown(): Promise<void> {
    this.exports.enqueue = undefined;
    await this.boss?.stop({ graceful: true, timeout: 5_000 });
    await this.db.log({ module: 'system', action: 'system_stopped', actorType: 'system', severity: 3 }).catch(() => undefined);
  }
}
