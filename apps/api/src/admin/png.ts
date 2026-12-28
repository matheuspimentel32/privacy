import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { refuse } from '../core/errors.js';

export interface Png { body: Buffer; width: number; height: number }
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Bytes por ponto em cada tipo de cor, sempre com 8 bits por canal. */
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
export const LOGO = { maxBytes: 512 * 1024, minWidth: 16, minHeight: 16, maxWidth: 2000, maxHeight: 1000 } as const;

function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length); out.writeUInt32BE(data.length, 0); out.write(type, 4, 'latin1'); data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length); return out;
}
/**
 * Confere o arquivo pelo conteúdo e monta outro só com a imagem: texto, metadados, blocos extras e
 * qualquer coisa depois do fim são descartados. O arquivo enviado nunca é guardado nem devolvido.
 */
export function rewritePng(raw: unknown): Png {
  const bad = () => refuse('LOGO_INVALID');
  if (!Buffer.isBuffer(raw) || raw.length < 57 || raw.length > LOGO.maxBytes || !raw.subarray(0, 8).equals(SIGNATURE)) throw bad();
  let at = 8, width = 0, height = 0, color = -1, palette: Buffer | null = null, alpha: Buffer | null = null, ended = false; const data: Buffer[] = [];
  while (!ended) {
    if (at + 12 > raw.length) throw bad();
    const size = raw.readUInt32BE(at), type = raw.toString('latin1', at + 4, at + 8), end = at + 12 + size;
    if (end > raw.length || crc32(raw.subarray(at + 4, end - 4)) !== raw.readUInt32BE(end - 4)) throw bad();
    const d = raw.subarray(at + 8, end - 4);
    if ((at === 8) !== (type === 'IHDR')) throw bad();
    if (type === 'IHDR') {
      if (size !== 13) throw bad();
      width = d.readUInt32BE(0); height = d.readUInt32BE(4); color = d[9]!;
      if (width < LOGO.minWidth || height < LOGO.minHeight || width > LOGO.maxWidth || height > LOGO.maxHeight) throw refuse('LOGO_SIZE');
      // 8 bits por canal, sem entrelaçamento: é o que a tela sempre envia.
      if (d[8] !== 8 || !(color in CHANNELS) || d[10] !== 0 || d[11] !== 0 || d[12] !== 0) throw bad();
    } else if (type === 'PLTE') { if (palette || size % 3 || !size || size > 768) throw bad(); palette = d; } else if (type === 'tRNS') { if (size > 256) throw bad(); alpha = d; } else if (type === 'IDAT') data.push(d); else if (type === 'IEND') ended = true;
    at = end;
  }
  if (!data.length || (color === 3) !== !!palette && color !== 2 && color !== 6) throw bad();
  const line = width * CHANNELS[color]! + 1, expected = line * height; let pixels: Buffer;
  // O limite de saída impede arquivo pequeno que se expande.
  try { pixels = inflateSync(Buffer.concat(data), { maxOutputLength: expected + 1 }); } catch { throw bad(); }
  if (pixels.length !== expected) throw bad();
  for (let y = 0; y < height; y++) if (pixels[y * line]! > 4) throw bad();
  const head = Buffer.alloc(13); head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = color;
  const body = Buffer.concat([SIGNATURE, chunk('IHDR', head), ...(color === 3 ? [chunk('PLTE', palette!)] : []), ...(alpha && [0, 2, 3].includes(color) ? [chunk('tRNS', alpha)] : []), chunk('IDAT', deflateSync(pixels, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
  return { body, width, height };
}
