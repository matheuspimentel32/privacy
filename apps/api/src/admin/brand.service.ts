import { Inject, Injectable } from '@nestjs/common';
import { actor } from '../core/context.js';
import { sha256 } from '../core/crypto.js';
import { Db } from '../core/db.js';
import { notFound } from '../core/errors.js';
import { rewritePng } from './png.js';

export interface Logo { version: string; width: number; height: number; dark: boolean }
const INFO = { sha256: true, width: true, height: true, dark: true } as const;

/** Logotipo da empresa. Fica no banco para que a tela de entrada não dependa do S3. */
@Injectable()
export class BrandService {
  constructor(@Inject(Db) private readonly db: Db) {}
  async info(): Promise<{ logo: Logo | null }> {
    const l = await this.db.client.brandLogo.findUnique({ where: { id: 1 }, select: INFO });
    return { logo: l ? { version: l.sha256.slice(0, 16), width: l.width, height: l.height, dark: l.dark } : null };
  }
  async image(): Promise<{ body: Buffer; dark: boolean; width: number; height: number } | null> {
    const l = await this.db.client.brandLogo.findUnique({ where: { id: 1 } });
    return l ? { body: Buffer.from(l.content), dark: l.dark, width: l.width, height: l.height } : null;
  }
  async save(raw: unknown, dark: boolean): Promise<{ logo: Logo | null }> {
    const png = rewritePng(raw), next = { content: new Uint8Array(png.body), sha256: sha256(png.body), width: png.width, height: png.height, dark, updatedBy: actor().userId };
    await this.db.tx(async (tx, log) => {
      const cur = await tx.brandLogo.findUnique({ where: { id: 1 }, select: INFO });
      await tx.brandLogo.upsert({ where: { id: 1 }, create: { id: 1, ...next }, update: next });
      log({ module: 'admin', action: 'logo_changed', entityType: 'brand_logo', entityId: 1, before: cur, after: { sha256: next.sha256, width: png.width, height: png.height, dark, size: png.body.length }, severity: 5 });
    });
    return this.info();
  }
  async remove(): Promise<void> {
    await this.db.tx(async (tx, log) => {
      const cur = await tx.brandLogo.findUnique({ where: { id: 1 }, select: INFO }); if (!cur) throw notFound();
      await tx.brandLogo.delete({ where: { id: 1 } });
      log({ module: 'admin', action: 'logo_removed', entityType: 'brand_logo', entityId: 1, before: cur, severity: 5 });
    });
  }
}
