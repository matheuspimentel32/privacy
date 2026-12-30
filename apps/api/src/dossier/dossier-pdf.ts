import PDFDocument from 'pdfkit';
import type { PdfReport } from '../exports/pdf.js';
import { safeText } from '../exports/pdf.js';

export type Block = { heading: string } | { text: string } | { warning: string } | { facts: [string, string][] } | { table: { head: string[]; widths: number[]; rows: string[][] } };
export interface DossierDoc { title: string; footer(page: number, pages: number): string; logo: PdfReport['logo']; cover: Block[]; parts: { title: string; blocks: Block[] }[] }
const LEFT = 48, TOP = 48, BOTTOM = 64, INK = '#000000', RULE = '#555555';

/** Preto sobre branco, sem depender de cor: títulos em negrito, avisos com moldura e tabelas com linhas. */
export function renderDossier(d: DossierDoc): Promise<Buffer> {
  return new Promise((ok, no) => {
    const doc = new PDFDocument({ size: 'A4', margins: { left: LEFT, right: LEFT, top: TOP, bottom: BOTTOM }, bufferPages: true, info: { Title: safeText(d.title), Author: 'CSD Privacy' } }), parts: Buffer[] = [];
    doc.on('data', (b: Buffer) => parts.push(b)); doc.on('end', () => ok(Buffer.concat(parts))); doc.on('error', no);
    const width = doc.page.width - LEFT * 2, limit = () => doc.page.height - BOTTOM;
    const room = (h: number) => { if (doc.y + h > limit() && doc.y > TOP) doc.addPage(); };
    const write = (s: string, o: { bold?: boolean; size?: number; gap?: number } = {}) => { doc.font(o.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(o.size ?? 10).fillColor(INK).text(safeText(s) || ' ', LEFT, doc.y, { width }); doc.y += o.gap ?? 4; };
    const table = (t: { head: string[]; widths: number[]; rows: string[][] }) => {
      const total = t.widths.reduce((a, b) => a + b, 0), cols = t.widths.map((w) => (w / total) * width), pad = 3;
      const line = (cells: string[], bold: boolean) => {
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8); const text = cells.map(safeText), h = Math.max(...text.map((c, i) => doc.heightOfString(c || ' ', { width: cols[i]! - pad * 2 }))) + pad * 2;
        if (doc.y + h > limit()) { doc.addPage(); if (!bold) line(t.head, true); }
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8).fillColor(INK); const y = doc.y; let x = LEFT; text.forEach((c, i) => { doc.text(c || ' ', x + pad, y + pad, { width: cols[i]! - pad * 2 }); x += cols[i]!; });
        doc.moveTo(LEFT, y + h).lineTo(LEFT + width, y + h).lineWidth(bold ? 1 : 0.4).strokeColor(RULE).stroke(); doc.y = y + h;
      };
      line(t.head, true); for (const r of t.rows) line(r, false); doc.y += 8;
    };
    const put = (b: Block) => {
      if ('heading' in b) { room(48); doc.y += 6; write(b.heading, { bold: true, size: 12 }); }
      else if ('text' in b) write(b.text, { gap: 6 });
      else if ('warning' in b) { const s = safeText(b.warning); doc.font('Helvetica-Bold').fontSize(10); const h = doc.heightOfString(s, { width: width - 20 }) + 16; room(h); const y = doc.y; doc.rect(LEFT, y, width, h).lineWidth(1.5).strokeColor(INK).stroke(); doc.fillColor(INK).text(s, LEFT + 10, y + 8, { width: width - 20 }); doc.y = y + h + 8; }
      else if ('table' in b) table(b.table);
      // Rótulo em uma linha e valor na seguinte: textos longos passam de página sem corte.
      else for (const [k, v] of b.facts) { room(30); write(k, { bold: true, size: 9, gap: 1 }); write(v || '—', { gap: 5 }); }
    };
    if (d.logo) { const k = Math.min(160 / d.logo.width, 48 / d.logo.height), w = d.logo.width * k, h = d.logo.height * k; if (d.logo.dark) doc.rect(LEFT, TOP, w + 16, h + 16).fill('#1F4E79'); doc.image(d.logo.body, LEFT + (d.logo.dark ? 8 : 0), TOP + (d.logo.dark ? 8 : 0), { width: w, height: h }); doc.y = TOP + h + 40; }
    write(d.title, { bold: true, size: 22, gap: 16 }); d.cover.forEach(put);
    for (const p of d.parts) { doc.addPage(); write(p.title, { bold: true, size: 16, gap: 8 }); p.blocks.forEach(put); }
    const pages = doc.bufferedPageRange();
    for (let i = 0; i < pages.count; i++) { doc.switchToPage(i); doc.page.margins.bottom = 0; doc.font('Helvetica').fontSize(8).fillColor(INK).text(safeText(d.footer(i + 1, pages.count)), LEFT, doc.page.height - 36, { width, align: 'center', lineBreak: false }); }
    doc.end();
  });
}
