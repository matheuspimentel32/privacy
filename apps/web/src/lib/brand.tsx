import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from './api.js';
import { useI18n } from './i18n.js';

export interface Logo { version: string; width: number; height: number; dark: boolean }
export type Slot = 'logo' | 'symbol';
type Brand = Record<Slot, Logo | null>;
const NONE: Brand = { logo: null, symbol: null };
const Ctx = createContext<Brand & { reload(): Promise<void> }>({ ...NONE, reload: async () => undefined });
export const useBrand = () => useContext(Ctx);
export const logoUrl = (l: Logo, slot: Slot = 'logo'): string => `/api/brand/${slot}?v=${l.version}`;
export function BrandProvider({ children }: { children: ReactNode }) {
  const [brand, set] = useState<Brand>(NONE), { symbol } = brand;
  // Sem resposta, a tela usa o texto: o logotipo nunca impede a entrada.
  const reload = useCallback(() => api.get<Brand>('/brand').then(set, () => undefined), []);
  useEffect(() => { void reload(); }, [reload]);
  // Ícone da aba: o símbolo enviado ou o padrão do sistema.
  useEffect(() => { const l = document.querySelector<HTMLLinkElement>('link[rel="icon"]'); if (l) { l.type = symbol ? 'image/png' : 'image/svg+xml'; l.href = symbol ? logoUrl(symbol, 'symbol') : '/favicon.svg'; } }, [symbol]);
  return <Ctx.Provider value={useMemo(() => ({ ...brand, reload }), [brand, reload])}>{children}</Ctx.Provider>;
}
/** Logotipo enviado, sobre o fundo em que ele se lê, ou o nome por extenso. */
export function BrandMark({ src, dark, small, className = '' }: { src: string; dark: boolean; small?: boolean; className?: string }) {
  const { t } = useI18n();
  return <span className={`inline-flex max-w-full items-center rounded-md ${small ? 'px-1.5 py-1' : 'px-2 py-1'} ${dark ? 'bg-bar' : 'bg-white'} ${className}`}><img src={src} alt={t('brand.alt')} className={`${small ? 'max-h-7 max-w-28' : 'max-h-14 max-w-full'} object-contain`} /></span>;
}

const MAX_FILE = 5 * 1024 * 1024, MAX_OUT = 512 * 1024, TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];
export const LOGO_TYPES = TYPES.join(',');
const read = (b: Blob): Promise<string> => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(new ApiError('LOGO_INVALID', 422)); r.readAsDataURL(b); });
/**
 * Redesenha a imagem e gera um PNG novo. Do arquivo original, só os pontos visíveis seguem para o servidor.
 * O SVG é aberto como imagem, modo em que o navegador não executa script nem busca recurso externo.
 */
export async function toPng(file: File): Promise<string> {
  if (!TYPES.includes(file.type)) throw new ApiError('LOGO_INVALID', 422);
  if (file.size > MAX_FILE) throw new ApiError('TOO_LARGE', 413);
  const img = new Image(); img.src = await read(file);
  await img.decode().catch(() => { throw new ApiError('LOGO_INVALID', 422); });
  const w = img.naturalWidth || 300, h = img.naturalHeight || 100, vector = file.type === 'image/svg+xml';
  for (let limit = 800; limit >= 100; limit = Math.floor(limit * 0.75)) {
    const k = Math.min(limit / w, (limit * 0.4) / h, vector ? Infinity : 1), c = document.createElement('canvas');
    c.width = Math.round(w * k); c.height = Math.round(h * k);
    if (c.width < 16 || c.height < 16) throw new ApiError('LOGO_SIZE', 422);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    const out = await new Promise<Blob | null>((ok) => { try { c.toBlob(ok, 'image/png'); } catch { ok(null); } });
    if (!out) break;
    if (out.size <= MAX_OUT) return read(out);
  }
  throw new ApiError('LOGO_INVALID', 422);
}
/** Volta do rascunho (data:) para o arquivo, sem passar pela rede. */
export function pngBlob(url: string): Blob { const s = atob(url.slice(url.indexOf(',') + 1)); return new Blob([Uint8Array.from(s, (c) => c.charCodeAt(0))], { type: 'image/png' }); }
