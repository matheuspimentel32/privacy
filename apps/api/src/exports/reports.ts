import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { type ActivityOptionField, auditQuery, formatDay, type LookupDimension, toCsv, today, translate } from '@csd/shared';
import { AuditService } from '../admin/audit.service.js';
import { BrandService } from '../admin/brand.service.js';
import { BackupService } from '../admin/backup.service.js';
import { CatalogService, LIST_COLUMNS } from '../admin/catalog.service.js';
import { OptionsService } from '../admin/options.service.js';
import type { Scope } from '../auth/access.js';
import { COLUMNS, toRow } from '../inventory/csv.js';
import { InventoryReader } from '../inventory/reader.js';
import { LookupService } from '../lookup/lookup.service.js';
import { CSV_MIME, type ExportResult, ExportService, JSON_MIME, PDF_MIME } from './export.service.js';
import { type PdfReport, renderPdf } from './pdf.js';

const csv = (rows: unknown[][]): ExportResult => ({ body: Buffer.from(toCsv(rows)), mime: CSV_MIME });
const label = (f: ActivityOptionField): string => translate('pt-BR', `field.inventory.${f}`);

/** Geradores dos arquivos. O alcance vem calculado de quem pediu, nunca do navegador. */
@Injectable()
export class Reports implements OnModuleInit {
  constructor(@Inject(ExportService) private readonly exports: ExportService, @Inject(InventoryReader) private readonly reader: InventoryReader, @Inject(OptionsService) private readonly options: OptionsService, @Inject(LookupService) private readonly lookup: LookupService,
    @Inject(AuditService) private readonly audit: AuditService, @Inject(BackupService) private readonly backup: BackupService, @Inject(CatalogService) private readonly catalog: CatalogService, @Inject(BrandService) private readonly brand: BrandService) {}

  private async pdf(r: Omit<PdfReport, 'logo'>): Promise<Buffer> { return renderPdf({ ...r, logo: await this.brand.image('logo') }); }

  onModuleInit(): void {
    this.exports.register('inventory', (p) => this.inventory(p.scope as Scope, p.ids as number[] | null, p.format as string));
    this.exports.register('activity', (p) => this.activity(p.scope as Scope, p.id as number, p.format as string));
    this.exports.register('lookup', (p) => this.lookupReport(p.scope as Scope, p.dimension as LookupDimension, p.itemId as number | undefined, p.format as string));
    this.exports.register('audit', async (p) => csv([AuditService.COLUMNS, ...(await this.audit.rows(auditQuery.parse(p.query)))]));
    this.exports.register('backup', async (p) => ({ body: await this.backup.build(p.kind as 'full', p.author as number | null), mime: JSON_MIME }));
    this.exports.register('lists', async () => csv([LIST_COLUMNS, ...(await this.catalog.listsCsv())]));
  }
  private async table(scope: Scope, ids: number[] | null) {
    const list = await this.reader.load(scope, ids ? { id: { in: ids } } : {}), fields = (await this.options.formConfig('inventory')).custom.filter((c) => c.active), custom = await this.options.customOf('activity', list.map((a) => a.id));
    return { head: [...COLUMNS, ...fields.map((f) => f.name)], rows: list.map((a) => toRow(a, custom.get(a.id), fields)) };
  }
  private async inventory(scope: Scope, ids: number[] | null, format: string): Promise<ExportResult> {
    const { head, rows } = await this.table(scope, ids);
    if (format === 'csv') return csv([head, ...rows]);
    const cols = [1, 2, 3, 5, 9, 10, 6];
    return { mime: PDF_MIME, body: await this.pdf({ title: 'Inventário de Dados', subtitle: `Emitido em ${formatDay(today())}. ${rows.length} atividade(s).`, landscape: true, head: cols.map((i) => head[i]!), widths: [13, 14, 18, 12, 24, 13, 9], rows: rows.map((r) => cols.map((i) => r[i] || '—')) }) };
  }
  private async activity(scope: Scope, id: number, format: string): Promise<ExportResult> {
    const { head, rows } = await this.table(scope, [id]);
    if (format === 'csv') return csv([head, ...rows]);
    return { mime: PDF_MIME, body: await this.pdf({ title: 'Ficha da atividade', subtitle: `Emitida em ${formatDay(today())}.`, landscape: false, head: ['Campo', 'Informação'], widths: [28, 72], rows: head.slice(1).map((h, i) => [h, rows[0]?.[i + 1] || '—']) }) };
  }
  private async lookupReport(scope: Scope, dim: LookupDimension, itemId: number | undefined, format: string): Promise<ExportResult> {
    const t = await this.lookup.table(scope, dim, itemId), head = ['Departamento', 'Processo', 'Atividade', ...t.columns.map(label)];
    if (format === 'csv') return csv([head, ...t.rows]);
    return { mime: PDF_MIME, body: await this.pdf({ title: 'Consulta de Dados', subtitle: `${translate('pt-BR', `dimension.${dim}`)}: ${t.item ?? 'todos os registros'}. Emitido em ${formatDay(today())}. ${t.rows.length} atividade(s).`, landscape: true, head, widths: [13, 14, 18, ...t.columns.map(() => 18)], rows: t.rows }) };
  }
}
