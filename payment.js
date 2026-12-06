// Payment page data + "pay for swap / pay for a live session". The admin approves the receipt (routes/admin.js).
const express = require('express');
const config = require('../config');
const db = require('../db');
const { HttpError, wrap, validationError } = require('../utils/httpError');
const { validatePayment } = require('../utils/validators');
const { auth } = require('../middleware/auth');
const { proofAndPhoto, removeUploaded } = require('../middleware/upload');

const router = express.Router();

// The frontend asks which numbers/prices to show on the payment page.
router.get('/config', (req, res) => {
  res.json({ ok: true, ...config.payment });
});

// multipart: purpose = 'swap' | 'live', refId = live session id (live only), payment = JSON text, proof = screenshot
router.post('/submit', auth, proofAndPhoto, wrap(async (req, res) => {
  const files = req.files || {};
  try {
    const purpose = req.body.purpose;
    if (!['swap', 'live'].includes(purpose)) throw new HttpError(400, 'purpose must be swap or live', 'VALIDATION');
    let refId = null;
    if (purpose === 'live') {
      refId = Number(req.body.refId);
      const [s] = await db.query('SELECT id FROM live_sessions WHERE id = ?', [refId]);
      if (!Number.isInteger(refId) || !s.length) throw new HttpError(404, 'Session not found', 'NOT_FOUND');
    }
    let input = null;
    try { input = JSON.parse(req.body.payment || 'null'); } catch { /* handled below */ }
    const pay = validatePayment(input || {});
    const errors = { ...pay.errors };
    const proof = files.proof && files.proof[0];
    if (!proof) errors.pay_proof = 'err_pay_proof';
    if (Object.keys(errors).length) throw validationError(errors);

    const [old] = await db.query(
      "SELECT status FROM payments WHERE user_id = ? AND purpose = ? AND ref_id <=> ? AND status IN ('pending_review','approved')",
      [req.user.id, purpose, refId]);
    if (old.length) throw new HttpError(409, old[0].status === 'approved' ? 'Already paid' : 'Payment is being reviewed', old[0].status === 'approved' ? 'ALREADY_PAID' : 'PAYMENT_PENDING');

    await db.query(
      `INSERT INTO payments (user_id, purpose, ref_id, method, amount, currency, sender_account, transaction_ref, proof_path)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      [req.user.id, purpose, refId, pay.clean.method, config.payment.amount, config.payment.currency, pay.clean.sender, pay.clean.ref, proof.filename]);
    res.status(201).json({ ok: true, status: 'pending_review' });
  } catch (err) {
    removeUploaded(files);
    if (err.code === 'ER_DUP_ENTRY') throw validationError({ pay_ref: 'err_pay_ref_used' });
    throw err;
  }
}));

module.exports = router;
