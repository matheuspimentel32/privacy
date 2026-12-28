import { crc32, deflateSync } from 'node:zlib';
/** Monta PNG de teste, inclusive malformado. */
export const chunk = (type: string, data: Buffer, badCrc = false): Buffer => { const o = Buffer.alloc(12 + data.length); o.writeUInt32BE(data.length, 0); o.write(type, 4, 'latin1'); data.copy(o, 8); o.writeUInt32BE((crc32(o.subarray(4, 8 + data.length)) ^ (badCrc ? 1 : 0)) >>> 0, 8 + data.length); return o; };
export const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const ihdr = (w: number, h: number, depth = 8, color = 2, interlace = 0): Buffer => { const b = Buffer.alloc(13); b.writeUInt32BE(w, 0); b.writeUInt32BE(h, 4); b[8] = depth; b[9] = color; b[12] = interlace; return chunk('IHDR', b); };
export const pixels = (w: number, h: number, shade = 120): Buffer => { const line = Buffer.alloc(w * 3 + 1, shade); line[0] = 0; return Buffer.concat(Array.from({ length: h }, () => line)); };
export const png = (w = 120, h = 40, shade = 120, extra: Buffer[] = [], tail = Buffer.alloc(0)): Buffer => Buffer.concat([SIG, ihdr(w, h), ...extra, chunk('IDAT', deflateSync(pixels(w, h, shade))), chunk('IEND', Buffer.alloc(0)), tail]);
