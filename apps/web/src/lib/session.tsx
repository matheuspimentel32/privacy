import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { Capability, ModuleKey } from '@csd/shared';
import { api, ApiError, setCsrf } from './api.js';

export interface Me {
  kind: 'sso' | 'root'; stage: 'PASSWORD' | 'TOTP' | 'READY'; userId: number | null; name: string; csrfToken: string; environment: 'DEV' | 'HML' | 'PRD'; roles: string[]; departments: { id: number; name: string }[];
  levels: Record<ModuleKey, 0 | 1 | 2>; caps: Record<Capability, boolean>; allDepartments: boolean; session: { idleMinutes: number; expiresAt: string; revalidateAt: string | null; reauthUntil: string | null };
}
interface State { me: Me | null; loading: boolean; failed: ApiError | null; refresh(): Promise<void>; counters: { requests: number; notices: number }; refreshCounters(): void }
const Ctx = createContext<State | null>(null);
export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null), [loading, setLoading] = useState(true), [failed, setFailed] = useState<ApiError | null>(null), [counters, setCounters] = useState({ requests: 0, notices: 0 });
  const refresh = useCallback(async () => {
    try { const m = await api.get<Me>('/auth/me'); setCsrf(m.csrfToken); setMe(m); setFailed(null); } catch (e) { setMe(null); setFailed(e instanceof ApiError && e.status !== 401 ? e : null); }
    setLoading(false);
  }, []);
  const refreshCounters = useCallback(() => { void api.get<{ requests: number; notices: number }>('/counters').then(setCounters, () => undefined); }, []);
  useEffect(() => { let on = true; void Promise.resolve().then(() => { if (on) void refresh(); }); return () => { on = false; }; }, [refresh]);
  const value = useMemo(() => ({ me, loading, failed, refresh, counters, refreshCounters }), [me, loading, failed, refresh, counters, refreshCounters]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export function useSession(): State { const c = useContext(Ctx); if (!c) throw new Error('SessionProvider ausente'); return c; }
export function useMe(): Me { const { me } = useSession(); if (!me) throw new Error('sem sessão'); return me; }
