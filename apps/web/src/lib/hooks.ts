import { useCallback, useEffect, useRef, useState } from 'react';
import { useBlocker } from 'react-router';
import { api, ApiError, SAVE_DRAFTS } from './api.js';
import { useMe } from './session.js';

interface Load<R> { data: R | undefined; error: ApiError | undefined; loading: boolean; reload(): void }
/** Lê da API. Mantém o último resultado na tela enquanto atualiza. */
export function useLoad<R>(path: string | null): Load<R> {
  const [s, set] = useState<{ path: string | null; data?: R; error?: ApiError }>({ path: null }), [n, bump] = useState(0);
  useEffect(() => {
    if (path === null) return;
    let on = true;
    api.get<R>(path).then((data) => { if (on) set({ path, data }); }, (e: unknown) => { if (on) set({ path, error: e instanceof ApiError ? e : new ApiError('INTERNAL', 500) }); });
    return () => { on = false; };
  }, [path, n]);
  return { data: s.data, error: s.path === path ? s.error : undefined, loading: path !== null && s.path !== path, reload: useCallback(() => bump((x) => x + 1), []) };
}
export function useDebounced<V>(value: V, ms = 300): V {
  const [v, set] = useState(value);
  useEffect(() => { const h = setTimeout(() => set(value), ms); return () => clearTimeout(h); }, [value, ms]);
  return v;
}

const PREFIX = 'csd.draft.';
export const clearDrafts = (): void => { for (const k of Object.keys(sessionStorage)) if (k.startsWith(PREFIX)) sessionStorage.removeItem(k); };
/** Estado de formulário que sobrevive à ida ao Entra ID. O rascunho é da pessoa e some depois de lido. */
export function useDraft<S>(name: string, initial: () => S): [S, (f: S | ((s: S) => S)) => void, { dirty: boolean; restored: boolean; clean(): void }] {
  const { userId } = useMe(), key = `${PREFIX}${userId ?? 'root'}.${name}`;
  const [start] = useState(() => {
    const raw = sessionStorage.getItem(key);
    if (raw) try { return { value: JSON.parse(raw) as S, restored: true }; } catch { /* rascunho ilegível: começa do zero */ }
    return { value: initial(), restored: false };
  });
  const [value, set] = useState(start.value), [dirty, setDirty] = useState(start.restored), ref = useRef({ value, dirty });
  useEffect(() => { ref.current = { value, dirty }; });
  useEffect(() => {
    sessionStorage.removeItem(key);
    const save = () => { if (ref.current.dirty) sessionStorage.setItem(key, JSON.stringify(ref.current.value)); };
    window.addEventListener(SAVE_DRAFTS, save); return () => window.removeEventListener(SAVE_DRAFTS, save);
  }, [key]);
  const update = useCallback((f: S | ((s: S) => S)) => { setDirty(true); set(f); }, []), clean = useCallback(() => { ref.current.dirty = false; setDirty(false); }, []);
  return [value, update, { dirty, restored: start.restored, clean }];
}
/** Pergunta antes de sair com alterações não salvas. A ida ao Entra ID guarda o rascunho e não pergunta. */
export function useLeaveGuard(dirty: boolean) {
  const leaving = useRef(false);
  useEffect(() => {
    const mark = () => { leaving.current = true; }, ask = (e: BeforeUnloadEvent) => { if (dirty && !leaving.current) e.preventDefault(); };
    window.addEventListener(SAVE_DRAFTS, mark); window.addEventListener('beforeunload', ask);
    return () => { window.removeEventListener(SAVE_DRAFTS, mark); window.removeEventListener('beforeunload', ask); };
  }, [dirty]);
  return useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname);
}
