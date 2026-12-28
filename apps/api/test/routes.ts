import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { CONTROLLERS } from '../src/app.js';
import { REAUTH, RULE, type Rule } from '../src/auth/guard.js';

export type Method = 'get' | 'post' | 'put' | 'delete';
export interface CodeRoute { method: Method; path: string; rule: Rule | undefined; reauth: boolean }
/** Todas as rotas, lidas do código, com os parâmetros ainda por preencher. */
export const codeRoutes: CodeRoute[] = CONTROLLERS.flatMap((C) => {
  const base = Reflect.getMetadata('path', C) as string, proto = C.prototype as unknown as Record<string, unknown>;
  return Object.getOwnPropertyNames(proto).flatMap((n) => {
    const fn = proto[n] as object; if (n === 'constructor' || typeof fn !== 'function' || !Reflect.hasMetadata('path', fn)) return [];
    const method = RequestMethod[Reflect.getMetadata('method', fn) as number]!.toLowerCase() as Method, path = `/api/${base}/${Reflect.getMetadata('path', fn) as string}`.replace(/\/+/g, '/').replace(/\/$/, '');
    return [{ method, path, rule: Reflect.getMetadata(RULE, fn) as Rule | undefined, reauth: Reflect.getMetadata(REAUTH, fn) === true }];
  });
});
/** Valores válidos no formato, para passar da conferência do endereço. */
export const fill = (p: string): string => p.replace(/:id/g, '999999').replace(':format', 'csv').replace(':key', p.startsWith('/api/admin/param') ? 'deadlines' : 'systems').replace(':module', 'inventory').replace(':field', 'purposes').replace(':kind', 'full').replace(':slot', 'logo');
