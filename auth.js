// Register, login, "who am I".
// POST /api/auth/register is exactly what the frontend api.js already sends (multipart form):
//   account  = JSON text  { firstName, lastName, email, phone, password, role, skills }
//              (teachers also send: specialty, bio, teachSkills, emailType)
//   payment  = JSON text  (learners only) { method, senderAccount, transactionRef }
//   proof    = payment screenshot file (learners only)
//   photo    = profile photo file (teachers only)
const express = require('express');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const config = require('../config');
const db = require('../db');
const { HttpError, wrap, validationError } = require('../utils/httpError');
const { validateAccount, validatePayment, cleanSkills } = require('../utils/validators');
const { privateUser, setSkills, skillsOf, transaction } = require('../utils/format');
const { signToken, auth } = require('../middleware/auth');
const { proofAndPhoto, removeUploaded } = require('../middleware/upload');

const router = express.Router();
const MAX_PHOTO_BYTES = 2 * 1024 * 1024;

// Slow down password guessing: 30 tries per 15 minutes per IP (AUTH_RATE_LIMIT in .env).
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.authRateLimit,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, code: 'TOO_MANY_REQUESTS', message: 'Too many attempts, try again later' },
});

// Multipart forms send objects as text, JSON requests send real objects. Accept both.
function readJsonField(value, name) {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    throw new HttpError(400, `"${name}" is not valid JSON`, 'BAD_JSON');
  }
}

const sameDummyHash = bcrypt.hashSync('not-a-real-password', 10); // keeps login time similar when the email does not exist

router.post('/register', authLimiter, proofAndPhoto, wrap(async (req, res) => {
  const files = req.files || {};
  try {
    const account = readJsonField(req.body.account, 'account');
    if (!account || typeof account !== 'object') throw new HttpError(400, 'Missing account data', 'VALIDATION');
    const role = account.role === 'teacher' ? 'teacher' : account.role === 'learner' ? 'learner' : null;
    if (!role) throw new HttpError(400, 'role must be learner or teacher', 'VALIDATION');

    const photo = files.photo && files.photo[0];
    const proof = files.proof && files.proof[0];
    account.specialty = account.specialty || account.spec;

    const errors = validateAccount(account, role, !!photo);
    if (photo && photo.size > MAX_PHOTO_BYTES) errors.photo = 'err_photo_size';

    const learnSkills = cleanSkills(account.skills);
    const teachSkills = cleanSkills(account.teachSkills);
    if (learnSkills === null || teachSkills === null) errors.skills = 'err_skills';

    if (Object.keys(errors).length) throw validationError(errors);

    const email = account.email.trim().toLowerCase();
    const passwordHash = await bcrypt.hash(account.password, 10);

    const userId = await transaction(async (conn) => {
      const [dup] = await conn.query('SELECT id FROM users WHERE email = ?', [email]);
      if (dup.length) throw validationError({ email: 'err_email_taken' });

      const [result] = await conn.query(
        `INSERT INTO users (first_name, last_name, email, phone, password_hash, role, status, specialty, bio, photo_path)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [account.firstName.trim(), account.lastName.trim(), email, account.phone.trim(), passwordHash, role,
          'active',
          role === 'teacher' ? account.specialty : null, role === 'teacher' ? account.bio.trim() : null,
          photo ? photo.filename : null]
      );
      const id = result.insertId;

      if (role === 'teacher') await setSkills(conn, id, 'teach', [...new Set([account.specialty, ...teachSkills])]);
      else await setSkills(conn, id, 'learn', learnSkills);

      return id;
    });

    const [[user]] = await db.query('SELECT * FROM users WHERE id = ?', [userId]);
    res.status(201).json({ ok: true, status: 'active', token: signToken(user), user: privateUser(user), next: role === 'teacher' ? 'exam' : 'home' });
  } catch (err) {
    removeUploaded(files); // do not keep the files of a failed request
    if (err.code === 'ER_DUP_ENTRY') {
      // Two requests at the same moment can pass the checks above; the database UNIQUE keys stop the second one.
      const key = /transaction_ref/.test(err.message) ? { pay_ref: 'err_pay_ref_used' } : { email: 'err_email_taken' };
      return sendFieldErrors(res, key);
    }
    throw err;
  }
}));

const sendFieldErrors = (res, errors) => res.status(400).json({ ok: false, code: 'VALIDATION', message: 'Please check the highlighted fields', errors });

router.post('/login', authLimiter, wrap(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  if (!email || !password) throw new HttpError(400, 'Email and password are required', 'VALIDATION');

  const [rows] = await db.query('SELECT * FROM users WHERE email = ?', [email]);
  const user = rows[0];
  const ok = await bcrypt.compare(password, user ? user.password_hash : sameDummyHash);
  if (!user || !ok) throw new HttpError(401, 'Wrong email or password', 'BAD_CREDENTIALS');

  if (user.status === 'pending_payment') throw new HttpError(403, 'Your payment is still being reviewed', 'ACCOUNT_PENDING');
  if (user.status === 'rejected') throw new HttpError(403, 'Your payment was rejected. You can send a new payment proof.', 'PAYMENT_REJECTED');
  if (user.status === 'suspended') throw new HttpError(403, 'Your account is suspended', 'ACCOUNT_SUSPENDED');

  res.json({ ok: true, token: signToken(user), user: privateUser(user) });
}));

router.get('/me', auth, wrap(async (req, res) => {
  res.json({ ok: true, user: privateUser(req.user), skills: await skillsOf(req.user.id) });
}));

// A learner whose payment was rejected sends a new receipt (same multipart format, account = { email, password }).
router.post('/resubmit-payment', authLimiter, proofAndPhoto, wrap(async (req, res) => {
  const files = req.files || {};
  try {
    const account = readJsonField(req.body.account, 'account') || {};
    const paymentInput = readJsonField(req.body.payment, 'payment');
    const [rows] = await db.query('SELECT * FROM users WHERE email = ?', [String(account.email || '').trim().toLowerCase()]);
    const user = rows[0];
    if (!user || !(await bcrypt.compare(String(account.password || ''), user.password_hash))) {
      throw new HttpError(401, 'Wrong email or password', 'BAD_CREDENTIALS');
    }
    if (user.status !== 'rejected') throw new HttpError(409, 'There is nothing to resubmit for this account', 'NOT_REJECTED');

    const errors = {};
    const pay = validatePayment(paymentInput || {});
    Object.assign(errors, pay.errors);
    const proof = files.proof && files.proof[0];
    if (!proof) errors.pay_proof = 'err_pay_proof';
    if (Object.keys(errors).length) throw validationError(errors);

    await transaction(async (conn) => {
      const [used] = await conn.query('SELECT id FROM payments WHERE transaction_ref = ?', [pay.clean.ref]);
      if (used.length) throw validationError({ pay_ref: 'err_pay_ref_used' });
      await conn.query(
        `INSERT INTO payments (user_id, method, amount, currency, sender_account, transaction_ref, proof_path)
         VALUES (?,?,?,?,?,?,?)`,
        [user.id, pay.clean.method, config.payment.amount, config.payment.currency, pay.clean.sender, pay.clean.ref, proof.filename]
      );
      await conn.query("UPDATE users SET status = 'pending_payment' WHERE id = ?", [user.id]);
    });
    res.status(201).json({ ok: true, status: 'pending_payment' });
  } catch (err) {
    removeUploaded(files);
    if (err.code === 'ER_DUP_ENTRY') return sendFieldErrors(res, { pay_ref: 'err_pay_ref_used' });
    throw err;
  }
}));

module.exports = router;
