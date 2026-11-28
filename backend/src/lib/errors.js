class AppError extends Error {
  constructor(status, message, code = 'ERROR', details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const badRequest = (msg, details) => new AppError(400, msg, 'BAD_REQUEST', details);
const unauthorized = (msg = 'Unauthorized') => new AppError(401, msg, 'UNAUTHORIZED');
const forbidden = (msg = 'Forbidden') => new AppError(403, msg, 'FORBIDDEN');
const notFound = (what = 'Resource') => new AppError(404, `${what} not found`, 'NOT_FOUND');
const conflict = (msg) => new AppError(409, msg, 'CONFLICT');
const unavailable = (msg) => new AppError(503, msg, 'SERVICE_UNAVAILABLE');

/** Wrap an async express handler so rejections reach the error middleware. */
const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

module.exports = { AppError, badRequest, unauthorized, forbidden, notFound, conflict, unavailable, ah };
