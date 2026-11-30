import type { NextFunction, Request, Response } from 'express';
import type { ZodTypeAny } from 'zod';
import { badRequest } from '../lib/errors';

type Schemas = Partial<Record<'params' | 'query' | 'body', ZodTypeAny>>;

/**
 * validate({ body, query, params }) - each is a zod schema. Parsed (coerced)
 * values replace the originals so handlers get clean, typed input.
 */
export const validate = (schemas: Schemas) => (req: Request, _res: Response, next: NextFunction) => {
  for (const part of ['params', 'query', 'body'] as const) {
    const schema = schemas[part];
    if (!schema) continue;
    const result = schema.safeParse(req[part] ?? {});
    if (!result.success) {
      return next(badRequest('Validation failed', result.error.flatten()));
    }
    if (part === 'query') {
      // req.query is a getter in Express 5; assign keys defensively for both 4/5.
      Object.defineProperty(req, 'query', { value: result.data, writable: true });
    } else {
      (req as unknown as Record<string, unknown>)[part] = result.data;
    }
  }
  return next();
};
