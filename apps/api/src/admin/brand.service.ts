import { Inject, Injectable } from '@nestjs/common';
import { actor } from '../core/context.js';
import { sha256 } from '../core/crypto.js';
import { Db } from '../core/db.js';
import { notFound } from '../core/errors.js';
import { rewritePng } from './png.js';

/** Logotipo completo (entrada e relatórios) e símbolo (menu e aba do navegador). */
export const BRAND_SLOTS = { logo: 1, symbol: 2 } as const;
export type BrandSlot = keyof typeof BRAND_SLOTS;
export interface Logo { version: string; width: number; height: number; dark: boolean }
const INFO = { sha256: true, width: true, height: true, dark: true } as const;

/** Logotipo da empresa. Fica no banco para que a tela de entrada não dependa do S3. */
@Injectable()
export class BrandService {
  constructor(@Inject(Db) private readonly db: Db) {}
  async info(): Promise<Record<BrandSlot, Logo | null>> {
    const rows = await this.db.client.brandLogo.findMany({ select: { id: true, ...INFO } });
    const view = (slot: BrandSlot): Logo | null => { const l = rows.find((x) => x.id === BRAND_SLOTS[slot]); return l ? { version: l.sha256.slice(0, 16), width: l.width, height: l.height, dark: l.dark } : null; };
    return { logo: view('logo'), symbol: view('symbol') };
  }
  async image(slot: BrandSlot): Promise<{ body: Buffer; dark: boolean; width: number; height: number } | null> {
    const l = await this.db.client.brandLogo.findUnique({ where: { id: BRAND_SLOTS[slot] } });
    return l ? { body: Buffer.from(l.content), dark: l.dark, width: l.width, height: l.height } : null;
  }
  async save(slot: BrandSlot, raw: unknown, dark: boolean): Promise<Record<BrandSlot, Logo | null>> {
    const id = BRAND_SLOTS[slot], png = rewritePng(raw), next = { content: new Uint8Array(png.body), sha256: sha256(png.body), width: png.width, height: png.height, dark, updatedBy: actor().userId };
    await this.db.tx(async (tx, log) => {
      const cur = await tx.brandLogo.findUnique({ where: { id }, select: INFO });
      await tx.brandLogo.upsert({ where: { id }, create: { id, ...next }, update: next });
      log({ module: 'admin', action: 'logo_changed', entityType: 'brand_logo', entityId: slot, before: cur, after: { sha256: next.sha256, width: png.width, height: png.height, dark, size: png.body.length }, severity: 5 });
    });
    return this.info();
  }
  async remove(slot: BrandSlot): Promise<void> {
    const id = BRAND_SLOTS[slot];
    await this.db.tx(async (tx, log) => {
      const cur = await tx.brandLogo.findUnique({ where: { id }, select: INFO }); if (!cur) throw notFound();
      await tx.brandLogo.delete({ where: { id } });
      log({ module: 'admin', action: 'logo_removed', entityType: 'brand_logo', entityId: slot, before: cur, severity: 5 });
    });
  }
}
