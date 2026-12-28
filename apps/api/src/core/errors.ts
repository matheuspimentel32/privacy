import { HttpException } from '@nestjs/common';
export interface FieldIssue { field: string; code: string }
/** Erro previsto. O texto exibido vem dos dicionários da tela, pelo código. */
export class AppError extends HttpException {
  constructor(readonly code: string, status: number, readonly details?: FieldIssue[] | Record<string, unknown>) { super(code, status); }
}
export const notFound = () => new AppError('NOT_FOUND', 404);
export const conflict = () => new AppError('CONFLICT', 409);
export const invalid = (details: FieldIssue[]) => new AppError('VALIDATION', 422, details);
export const refuse = (code: string, details?: Record<string, unknown>) => new AppError(code, 422, details);
