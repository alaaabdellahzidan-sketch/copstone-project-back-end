// Throw this from any route to send a clean error to the frontend:
//   throw new HttpError(400, 'Email is already used', 'EMAIL_TAKEN');
// "code" is a short machine-readable word the frontend can translate (the site has 6 languages).
class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code || 'ERROR';
  }
}

// Express 4 does not catch errors from async functions by itself, so we wrap every route.
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// 400 with a list of field errors:  { fname: 'err_fname', email: 'err_email' }
const validationError = (errors) => {
  const e = new HttpError(400, 'Please check the highlighted fields', 'VALIDATION');
  e.errors = errors;
  return e;
};

module.exports = { HttpError, wrap, validationError };
