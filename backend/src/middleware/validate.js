const { badRequest } = require('../lib/errors');

/**
 * validate({ body, query, params }) - each is a zod schema. Parsed (coerced)
 * values replace the originals so handlers get clean, typed input.
 */
const validate = (schemas) => (req, _res, next) => {
  for (const part of ['params', 'query', 'body']) {
    if (!schemas[part]) continue;
    const result = schemas[part].safeParse(req[part] ?? {});
    if (!result.success) {
      return next(badRequest('Validation failed', result.error.flatten()));
    }
    if (part === 'query') {
      // req.query is a getter in Express 5; assign keys defensively for both 4/5.
      Object.defineProperty(req, 'query', { value: result.data, writable: true });
    } else {
      req[part] = result.data;
    }
  }
  return next();
};

module.exports = { validate };
