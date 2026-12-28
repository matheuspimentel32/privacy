import { AsyncLocalStorage } from 'node:async_hooks';
import type { Access } from '../auth/access.js';
export interface SessionInfo {
  id: string; kind: 'sso' | 'root'; stage: string; csrfToken: string; userId: number | null; userName: string | null;
  createdAt: Date; expiresAt: Date; validatedAt: Date; reauthAt: Date | null; nameId: string | null; sessionIndex: string | null; groups: string[];
}
export interface RequestContext {
  requestId: string; ip: string; userAgent: string; method: string; route: string;
  session?: SessionInfo; access?: Access;
  /** A recusa desta requisição já está na trilha: o filtro de erros não repete. */
  recorded?: boolean;
}
export const requestContext = new AsyncLocalStorage<RequestContext>();
export const ctx = (): RequestContext | undefined => requestContext.getStore();
/** Sessão da requisição atual. Só chamar em rota protegida. */
export function actor(): { userId: number | null; access: Access; session: SessionInfo } {
  const c = ctx();
  if (!c?.session || !c.access) throw new Error('rota sem sessão');
  return { userId: c.session.userId, access: c.access, session: c.session };
}
