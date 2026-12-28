import { randomUUID } from 'node:crypto';
import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Inject, Injectable, type PipeTransform } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import type { z } from 'zod';
import { requestContext } from './context.js';
import { Db } from './db.js';
import { AppError, invalid } from './errors.js';
import { errorInfo, logger } from './logger.js';
import { refusal, Refusals } from './refusals.js';

/** Aceita só os campos previstos no esquema (allowlist). Campo extra é recusado. */
@Injectable()
export class Zod<T extends z.ZodType> implements PipeTransform {
  constructor(private readonly schema: T) {}
  transform(v: unknown): z.output<T> {
    const r = this.schema.safeParse(v ?? {});
    if (r.success) return r.data;
    throw invalid(r.error.issues.slice(0, 30).map((i) => ({ field: [...i.path, ...(i.code === 'unrecognized_keys' ? ['extra'] : [])].join('.') || 'body', code: i.code === 'too_big' ? 'TOO_LONG' : i.code === 'too_small' ? 'REQUIRED' : 'INVALID' })));
  }
}
export const zod = <T extends z.ZodType>(s: T) => new Zod(s);

export function contextMiddleware(req: Request, res: Response, next: NextFunction): void {
  const requestId = randomUUID();
  res.setHeader('X-Request-Id', requestId);
  requestContext.run({ requestId, ip: req.ip ?? '', userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300), method: req.method, route: req.path }, next);
}

/** Toda recusa e todo erro passam por aqui: resposta genérica para a pessoa, evento completo na trilha. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  constructor(@Inject(Db) private readonly db: Db, @Inject(Refusals) private readonly refusals: Refusals) {}
  async catch(e: unknown, host: ArgumentsHost): Promise<void> {
    const res = host.switchToHttp().getResponse<Response>(), requestId = String(res.getHeader('X-Request-Id') ?? '');
    let status = 500, code = 'INTERNAL', reason = '', details: unknown;
    const raw = (e as { status?: number })?.status ?? 0;
    if (e instanceof AppError) { status = e.getStatus(); code = e.code; details = e.details; }
    else if (e instanceof HttpException) { status = e.getStatus(); code = status === 404 ? 'NOT_FOUND' : status === 413 ? 'TOO_LARGE' : status < 500 ? 'VALIDATION' : 'INTERNAL'; }
    else if (raw >= 400 && raw < 500) { status = raw; code = raw === 413 ? 'TOO_LARGE' : 'VALIDATION'; }
    if (!(e instanceof AppError) && code === 'VALIDATION') reason = 'MALFORMED';
    if (status >= 500) {
      const info = errorInfo(e);
      logger.error({ err: info }, 'erro interno');
      void this.db.log({ module: 'system', action: 'internal_error', result: 'error', reason: info.type, severity: info.type === 'DecryptError' ? 8 : 6, httpStatus: status }).catch(() => logger.error('falha ao registrar erro na trilha'));
    } else {
      const event = refusal(reason || code, status, details, e instanceof AppError);
      if (event) await this.refusals.record(event).catch((x: unknown) => logger.error({ err: errorInfo(x) }, 'falha ao registrar recusa na trilha'));
    }
    if (res.headersSent) { res.end(); return; }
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
