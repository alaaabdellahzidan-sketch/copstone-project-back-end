// Last stop for every error. Always answers with JSON: { ok:false, code, message, errors? }
const { HttpError } = require('../utils/httpError');

const notFound = (req, res) => res.status(404).json({ ok: false, code: 'NOT_FOUND', message: 'Route not found' });

// eslint-disable-next-line no-unused-vars
const errorHandler = (err, req, res, next) => {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ ok: false, code: err.code, message: err.message, ...(err.errors ? { errors: err.errors } : {}) });
  }
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ ok: false, code: 'FILE_TOO_LARGE', message: 'File is too large (max 5 MB)' });
  if (err.code === 'BAD_FILE_TYPE') return res.status(400).json({ ok: false, code: 'BAD_FILE_TYPE', message: err.message });
  if (err.name === 'MulterError') return res.status(400).json({ ok: false, code: 'UPLOAD_ERROR', message: err.message });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ ok: false, code: 'BAD_JSON', message: 'Request body is not valid JSON' });

  console.error(err); // real details stay in the terminal, never sent to the browser
  res.status(500).json({ ok: false, code: 'SERVER_ERROR', message: 'Something went wrong on the server' });
};

module.exports = { notFound, errorHandler };
