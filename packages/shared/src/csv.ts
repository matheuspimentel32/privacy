const FORMULA = /^[=+\-@\t\r]/;
/** Neutraliza fórmula: a planilha passa a tratar a célula como texto. */
export const neutralize = (v: string): string => (FORMULA.test(v) ? `'${v}` : v);
export const restore = (v: string): string => v.replace(/^'(?=[=+\-@\t\r])/, '');
const cell = (v: unknown): string => `"${neutralize(String(v ?? '')).replace(/"/g, '""')}"`;
/** CSV com ";" e BOM, para abrir no Excel em português. */
export const toCsv = (rows: readonly (readonly unknown[])[]): string => '\ufeff' + rows.map((r) => r.map(cell).join(';')).join('\r\n') + '\r\n';

export class CsvError extends Error { constructor(readonly code: 'CSV_QUOTES' | 'CSV_ROWS' | 'CSV_CELL') { super(code); } }
/** Aceita ";" ou ",". Limita linhas e tamanho da célula durante a leitura. */
export function parseCsv(input: string, maxRows = 2001, maxCell = 20_000): string[][] {
  const s = input.replace(/^\ufeff/, '');
  const head = s.split(/\r?\n/, 1)[0] ?? '';
  const sep = head.split(';').length >= head.split(',').length ? ';' : ',';
  const out: string[][] = [];
  let row: string[] = [], c = '', quoted = false, closed = false;
  const endCell = () => { row.push(c); c = ''; closed = false; };
  const endRow = () => { endCell(); if (row.some((x) => x.trim())) { out.push(row); if (out.length > maxRows) throw new CsvError('CSV_ROWS'); } row = []; };
  for (let n = 0; n < s.length; n++) {
    const x = s[n]!;
    if (quoted) {
      if (x === '"') { if (s[n + 1] === '"') { c += '"'; n++; } else { quoted = false; closed = true; } } else c += x;
    } else if (x === '"' && !c && !closed) quoted = true;
    else if (x === sep) endCell();
    else if (x === '\n') endRow();
    else if (x !== '\r') c += x;
    if (c.length > maxCell) throw new CsvError('CSV_CELL');
  }
  if (quoted) throw new CsvError('CSV_QUOTES');
  if (c || row.length) endRow();
  return out;
}
/** UTF-8 válido ou, senão, Windows-1252. */
export function decodeText(b: Uint8Array): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
}
export const splitMulti = (v: string): string[] => [...new Set(v.split(';').map((x) => x.trim()).filter(Boolean))];
/** Chave de comparação: sem diferença de maiúsculas, acentos ou espaços repetidos. */
export const fold = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
