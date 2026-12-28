import PDFDocument from 'pdfkit';
import { formatDay, today } from '@csd/shared';

const NAVY = '#002435', LINE = '#DDE1E7', INK = '#323232';
export interface PdfReport { title: string; subtitle: string; landscape: boolean; head: string[]; widths: number[]; rows: string[][] }
/** Tabela com cabeçalho repetido em cada página. Fonte embutida equivalente à Arial, sem recurso externo. */
export function renderPdf(r: PdfReport): Promise<Buffer> {
  return new Promise((ok, no) => {
    const doc = new PDFDocument({ size: 'A4', layout: r.landscape ? 'landscape' : 'portrait', margin: 36, bufferPages: true, info: { Title: r.title, Author: 'CSD Privacy' } });
    const parts: Buffer[] = [];
    doc.on('data', (b: Buffer) => parts.push(b)); doc.on('end', () => ok(Buffer.concat(parts))); doc.on('error', no);
    const left = 36, width = doc.page.width - 72, bottom = doc.page.height - 48, size = r.landscape ? 7 : 9, pad = 4;
    const total = r.widths.reduce((a, b) => a + b, 0), cols = r.widths.map((w) => (w / total) * width);
    // Caractere fora da fonte padrão vira "?" em vez de quebrar o arquivo.
    const safe = (s: string) => s.replace(/[^\u0020-\u007e\u00a0-\u00ff\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026\n]/g, '?');
    doc.font('Helvetica-Bold').fontSize(14).fillColor(NAVY).text(r.title, left, 36, { width });
    doc.font('Helvetica').fontSize(9).fillColor(INK).text(r.subtitle, { width });
    let y = doc.y + 8;
    const heightOf = (cells: string[], bold: boolean) => { doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size); return Math.max(...cells.map((c, i) => doc.heightOfString(c || ' ', { width: cols[i]! - pad * 2 }))) + pad * 2; };
    const line = (cells: string[], h: number, head: boolean) => {
      let x = left;
      if (head) doc.rect(left, y, width, h).fill(NAVY);
      cells.forEach((c, i) => {
        doc.font(head || (!r.landscape && i === 0) ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(head ? '#FFFFFF' : INK).text(c, x + pad, y + pad, { width: cols[i]! - pad * 2, height: h - pad, ellipsis: true });
        x += cols[i]!;
      });
      y += h;
      doc.moveTo(left, y).lineTo(left + width, y).lineWidth(0.5).strokeColor(LINE).stroke();
    };
    const head = r.head.map(safe), hh = heightOf(head, true);
    line(head, hh, true);
    for (const raw of r.rows) {
      const cells = raw.map(safe), h = Math.min(heightOf(cells, false), bottom - 60 - hh);
      if (y + h > bottom) { doc.addPage(); y = 36; line(head, hh, true); }
      line(cells, h, false);
    }
    const pages = doc.bufferedPageRange();
    for (let i = 0; i < pages.count; i++) {
      doc.switchToPage(i); doc.page.margins.bottom = 0;
      doc.font('Helvetica').fontSize(8).fillColor(INK).text(`CSD Privacy   RESTRITO   Emitido em ${formatDay(today())}   Página ${i + 1} de ${pages.count}`, left, doc.page.height - 30, { width, align: 'right', lineBreak: false });
    }
    doc.end();
  });
}
