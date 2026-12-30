/** Cliente da API. Sessão no cookie; aqui só fica o token CSRF, em memória. */
export interface Issue { field: string; code: string }
export class ApiError extends Error {
  constructor(readonly code: string, readonly status: number, readonly issues: Issue[] = [], readonly requestId = '') { super(code); }
}
let csrf = '';
export const setCsrf = (t: string): void => { csrf = t; };

/** Avisa os formulários para guardar o que foi digitado, antes de sair para o Entra ID. */
export const SAVE_DRAFTS = 'csd:save-drafts';
const here = (): string => encodeURIComponent(location.pathname + location.search);
export function goTo(path: '/api/auth/login' | '/api/auth/reauth'): void {
  window.dispatchEvent(new Event(SAVE_DRAFTS));
  location.assign(`${path}?returnTo=${here()}`);
}

type Body = { json?: unknown; file?: Blob; mime?: string };
async function call<R>(method: string, path: string, body?: Body, headers: Record<string, string> = {}): Promise<R> {
  let r: Response;
  try {
    r = await fetch(`/api${path}`, {
      method, credentials: 'same-origin', cache: 'no-store',
      headers: { ...(method !== 'GET' ? { 'X-CSRF-Token': csrf } : {}), ...(body?.json !== undefined ? { 'Content-Type': 'application/json' } : body?.file ? { 'Content-Type': body.mime! } : {}), ...headers },
      ...(body?.json !== undefined ? { body: JSON.stringify(body.json) } : body?.file ? { body: body.file } : {}),
    });
  } catch { throw new ApiError('NETWORK', 0); }
  if (r.status === 204) return undefined as R;
  const data = (await r.json().catch(() => null)) as (R & { code?: string; details?: Issue[] | object; requestId?: string }) | null;
  if (r.ok && data !== null) return data;
  const code = data?.code ?? 'INTERNAL';
  if (code === 'REVALIDATE_REQUIRED') { goTo('/api/auth/login'); return new Promise<R>(() => undefined); }
  if (code === 'SESSION_EXPIRED' || (code === 'UNAUTHENTICATED' && path !== '/auth/me')) {
    window.dispatchEvent(new Event(SAVE_DRAFTS));
    location.assign(`/entrar?erro=SESSION_EXPIRED&returnTo=${here()}`); return new Promise<R>(() => undefined);
  }
  throw new ApiError(code, r.status, Array.isArray(data?.details) ? data.details : [], data?.requestId ?? '');
}
export const api = {
  get: <R>(p: string) => call<R>('GET', p),
  post: <R = void>(p: string, json: unknown = {}, headers?: Record<string, string>) => call<R>('POST', p, { json }, headers),
  put: <R = void>(p: string, json: unknown) => call<R>('PUT', p, { json }),
  del: (p: string) => call<void>('DELETE', p),
  image: (p: string, file: Blob) => call<void>('PUT', p, { file, mime: 'image/png' }),
  file: <R>(p: string, file: Blob, mime: 'text/csv' | 'application/octet-stream' | 'application/pdf') => call<R>('POST', p, { file, mime }),
};
export const query = (o: Record<string, string | number | undefined | null | false>): string => {
  const q = new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '' && v !== false).map(([k, v]) => [k, String(v)])).toString();
  return q ? `?${q}` : '';
};
/** Pede o arquivo, espera a geração e baixa. */
export async function exportFile(path: string, body: unknown = {}): Promise<string | null> {
  const { id } = await api.post<{ id: string }>(path, body);
  for (let i = 0; i < 120; i++) {
    const s = await api.get<{ status: 'PENDING' | 'READY' | 'FAILED'; sha256: string | null }>(`/exports/${id}`);
    if (s.status === 'FAILED') break;
    if (s.status === 'READY') { downloadUrl(`/api/exports/${id}/file`); return s.sha256; }
    await new Promise((r) => setTimeout(r, i < 5 ? 300 : 1000));
  }
  throw new ApiError('EXPORT_FAILED', 500);
}
export function downloadUrl(href: string): void { const a = document.createElement('a'); a.href = href; a.download = ''; document.body.append(a); a.click(); a.remove(); }
