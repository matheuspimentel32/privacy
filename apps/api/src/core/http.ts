import { randomUUID } from 'node:crypto';
import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Injectable, type PipeTransform } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import type { z } from 'zod';
import { requestContext } from './context.js';
import { AppError, invalid } from './errors.js';
import { errorInfo, logger } from './logger.js';

/** Aceita só os campos previstos no esquema (allowlist). Campo extra é recusado. */
@Injectable()
export class Zod<T extends z.ZodType> implements PipeTransform {
  constructor(private readonly schema: T) {}
  transform(v: unknown): z.output<T> {
    const r = this.schema.safeParse(v ?? {});
    if (r.success) return r.data;
    throw invalid(r.error.issues.slice(0, 30).map((i) => ({ field: i.path.join('.') || (i.code === 'unrecognized_keys' ? 'extra' : 'body'), code: i.code === 'too_big' ? 'TOO_LONG' : i.code === 'too_small' ? 'REQUIRED' : 'INVALID' })));
  }
}
export const zod = <T extends z.ZodType>(s: T) => new Zod(s);

export function contextMiddleware(req: Request, res: Response, next: NextFunction): void {
  const requestId = randomUUID();
  res.setHeader('X-Request-Id', requestId);
  requestContext.run({ requestId, ip: req.ip ?? '', userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300), method: req.method, route: req.path }, next);
}

@Catch()
export class ErrorFilter implements ExceptionFilter {
  /** Preenchido na partida: registra o erro interno também na trilha. */
  static onInternal: ((e: unknown) => Promise<void>) | undefined;
  catch(e: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>(), requestId = String(res.getHeader('X-Request-Id') ?? '');
    if (res.headersSent) { res.end(); return; }
    let status = 500, code = 'INTERNAL', details: unknown;
    if (e instanceof AppError) { status = e.getStatus(); code = e.code; details = e.details; }
    else if (e instanceof HttpException) { status = e.getStatus(); code = status === 404 ? 'NOT_FOUND' : status === 413 ? 'TOO_LARGE' : status < 500 ? 'VALIDATION' : 'INTERNAL'; }
    else if ([400, 413].includes((e as { status?: number })?.status ?? 0)) { status = (e as { status: number }).status; code = status === 413 ? 'TOO_LARGE' : 'VALIDATION'; }
    if (status >= 500) {
      logger.error({ err: errorInfo(e) }, 'erro interno');
      void ErrorFilter.onInternal?.(e).catch(() => logger.error('falha ao registrar erro na trilha'));
    }
    res.status(status).json({ code, requestId, ...(details ? { details } : {}) });
  }
}
/** Arquivo para baixar: nunca é aberto na página do sistema. */
export function sendFile(res: Response, name: string, mime: string, body: Buffer | string): void {
  res.setHeader('Content-Type', mime);
  res.setHeader('Content-Disposition', `attachment; filename="${name.replace(/[^\w.-]/g, '_')}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}
