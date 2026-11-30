import type { NextFunction, Request, Response } from 'express';

export class AppError extends Error {
  status: number;
  code: string;
  details?: unknown;
  /** false = never retry (queue consumers). */
  retryable?: boolean;
  /** AI provider that raised it (AI router). */
  provider?: string;

  constructor(status: number, message: string, code = 'ERROR', details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (msg: string, details?: unknown) => new AppError(400, msg, 'BAD_REQUEST', details);
export const unauthorized = (msg = 'Unauthorized') => new AppError(401, msg, 'UNAUTHORIZED');
export const forbidden = (msg = 'Forbidden') => new AppError(403, msg, 'FORBIDDEN');
export const notFound = (what = 'Resource') => new AppError(404, `${what} not found`, 'NOT_FOUND');
export const conflict = (msg: string) => new AppError(409, msg, 'CONFLICT');
export const unavailable = (msg: string) => new AppError(503, msg, 'SERVICE_UNAVAILABLE');

/**
 * Request after `validate()`: body/query/params have been parsed by zod, so
 * handlers read them as already-coerced values (numbers, dates...).
 * Typed loosely on purpose; the zod schema next to each route is the contract.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ValidatedRequest = Request<any, any, any, any>;
export type AsyncHandler = (req: ValidatedRequest, res: Response, next: NextFunction) => Promise<unknown>;

/** Wrap an async express handler so rejections reach the error middleware. */
export const ah = (fn: AsyncHandler) => (req: Request, res: Response, next: NextFunction) =>
  Promise.resolve(fn(req as ValidatedRequest, res, next)).catch(next);

/** Message of anything thrown (catch variables are `unknown`). */
export const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** Read an optional property from a caught error (code, retryable, provider...). */
export const errProp = <T = unknown>(e: unknown, key: string): T | undefined =>
  e && typeof e === 'object' && key in e ? ((e as Record<string, unknown>)[key] as T) : undefined;
