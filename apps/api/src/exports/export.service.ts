import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AuditInput } from '../core/audit.js';
import { actor } from '../core/context.js';
import { Db } from '../core/db.js';
import { AppError, notFound } from '../core/errors.js';
import { errorInfo, logger } from '../core/logger.js';
import { Params } from '../core/params.js';
import { Storage } from './storage.js';

export interface ExportResult { body: Buffer; mime: string }
export const CSV_MIME = 'text/csv; charset=utf-8', PDF_MIME = 'application/pdf', JSON_MIME = 'application/json';
type Builder = (params: Record<string, unknown>, fileId: string) => Promise<ExportResult>;

/** Geração em segundo plano. O arquivo fica no S3, expira e só quem pediu consegue baixar. */
@Injectable()
export class ExportService {
  private readonly builders = new Map<string, Builder>();
  /** Definido pelo módulo de tarefas. Sem ele, gera na própria requisição. */
  enqueue: ((id: string, kind: string, params: Record<string, unknown>) => Promise<void>) | undefined;
  constructor(@Inject(Db) private readonly db: Db, @Inject(Storage) private readonly storage: Storage, @Inject(Params) private readonly params: Params) {}

  register(kind: string, fn: Builder): void { this.builders.set(kind, fn); }

  async request(kind: string, params: Record<string, unknown>, fileName: string, mime: string, event: AuditInput): Promise<{ id: string }> {
    const { userId, session } = actor(), p = await this.params.get('security'), id = randomUUID();
    await this.db.tx(async (tx, log) => {
      const who = userId ?? 0;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(746200, ${who}::int)`;
      const running = await tx.exportFile.count({ where: { userId, status: 'PENDING', createdAt: { gt: new Date(Date.now() - 10 * 60_000) } } });
      if (running >= p.maxExportsPerUser) throw new AppError('EXPORT_LIMIT', 429);
      await tx.exportFile.create({ data: { id, userId, fileName, mime, expiresAt: new Date(Date.now() + p.exportExpiryMinutes * 60_000) } });
      log({ severity: 5, ...event, sessionRef: session.id });
    });
    if (this.enqueue) await this.enqueue(id, kind, params); else await this.run(id, kind, params);
    return { id };
  }
  async run(id: string, kind: string, params: Record<string, unknown>): Promise<void> {
    try {
      const r = await this.builders.get(kind)!(params, id), key = `exports/${id}`;
      await this.storage.put(key, r.body, r.mime);
      await this.db.client.exportFile.updateMany({ where: { id }, data: { status: 'READY', objectKey: key, size: r.body.length } });
    } catch (e) {
      logger.error({ err: errorInfo(e), kind }, 'falha na exportação');
      await this.db.tx(async (tx, log) => {
        const f = await tx.exportFile.findUnique({ where: { id } });
        await tx.exportFile.updateMany({ where: { id }, data: { status: 'FAILED' } });
        log({ module: 'system', action: 'export_failed', entityType: 'export_file', entityId: id, result: 'error', reason: errorInfo(e).type, after: { kind }, severity: 6, ...(f?.userId ? { actorUserId: f.userId, actorType: 'user' as const } : {}) });
      });
    }
  }
  private async mine(id: string) {
    const f = await this.db.client.exportFile.findUnique({ where: { id } });
    if (!f || f.userId !== actor().userId || f.expiresAt < new Date()) throw notFound();
    return f;
  }
  /** No dossiê, vai junto o código de conferência: ele não pode estar dentro do próprio arquivo. */
  async status(id: string) {
    const f = await this.mine(id), d = f.dossierId ? await this.db.client.dossier.findUnique({ where: { id: f.dossierId } }) : null;
    return { id, status: f.status, fileName: f.fileName, sha256: d?.sha256 ?? null };
  }
  async download(id: string) {
    const f = await this.mine(id);
    if (f.status !== 'READY' || !f.objectKey) throw notFound();
    const body = await this.storage.get(f.objectKey);
    // Quem pediu já está na trilha. Aqui fica registrado que o arquivo saiu do sistema.
    await this.db.log({ module: 'system', action: 'export_downloaded', entityType: 'export_file', entityId: id, after: { fileName: f.fileName, size: f.size }, severity: 5 });
    return { name: f.fileName, mime: f.mime, body };
  }
  async purge(): Promise<void> {
    for (const f of await this.db.client.exportFile.findMany({ where: { expiresAt: { lt: new Date() } }, take: 500 })) {
      if (f.objectKey) await this.storage.remove(f.objectKey);
      await this.db.client.exportFile.delete({ where: { id: f.id } });
    }
  }
}
