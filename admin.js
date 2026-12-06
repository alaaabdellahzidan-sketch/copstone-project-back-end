// Admin only: check registration payments and activate (or refuse) learner accounts.
const express = require('express');
const fs = require('fs');
const path = require('path');
const db = require('../db');
const { HttpError, wrap, validationError } = require('../utils/httpError');
const { transaction } = require('../utils/format');
const { auth, requireRole } = require('../middleware/auth');
const { DIRS } = require('../middleware/upload');

const router = express.Router();
router.use(auth, requireRole('admin'));

// GET /api/admin/payments?status=pending_review (default) | approved | rejected | all
router.get('/payments', wrap(async (req, res) => {
  const status = req.query.status || 'pending_review';
  const [rows] = await db.query(
    `SELECT p.*, u.first_name, u.last_name, u.email, u.phone
       FROM payments p JOIN users u ON u.id = p.user_id
      ${status === 'all' ? '' : 'WHERE p.status = ?'} ORDER BY p.created_at`, status === 'all' ? [] : [status]);
  res.json({
    ok: true,
    payments: rows.map((p) => ({
      id: p.id, status: p.status, purpose: p.purpose, refId: p.ref_id, method: p.method, amount: Number(p.amount), currency: p.currency,
      senderAccount: p.sender_account, transactionRef: p.transaction_ref, adminNote: p.admin_note, createdAt: p.created_at,
      proofUrl: `/api/admin/payments/${p.id}/proof`,
      user: { id: p.user_id, name: `${p.first_name} ${p.last_name}`, email: p.email, phone: p.phone },
    })),
  });
}));

// The screenshot. Not public: the request must carry the admin token.
router.get('/payments/:id/proof', wrap(async (req, res) => {
  const [rows] = await db.query('SELECT proof_path FROM payments WHERE id = ?', [req.params.id]);
  if (!rows[0]) throw new HttpError(404, 'Payment not found', 'NOT_FOUND');
  const file = path.join(DIRS.proof, path.basename(rows[0].proof_path)); // basename: no path tricks
  if (!fs.existsSync(file)) throw new HttpError(404, 'File not found', 'NOT_FOUND');
  res.sendFile(file);
}));

// { status: 'approved' | 'rejected', note? }
router.patch('/payments/:id', wrap(async (req, res) => {
  const status = req.body.status;
  if (!['approved', 'rejected'].includes(status)) throw validationError({ status: 'err_status' });
  const note = String(req.body.note || '').trim().slice(0, 255) || null;

  await transaction(async (conn) => {
    const [rows] = await conn.query('SELECT * FROM payments WHERE id = ? FOR UPDATE', [req.params.id]);
    const p = rows[0];
    if (!p) throw new HttpError(404, 'Payment not found', 'NOT_FOUND');
    if (p.status !== 'pending_review') throw new HttpError(409, 'This payment was already reviewed', 'ALREADY_REVIEWED');

    await conn.query('UPDATE payments SET status = ?, admin_note = ?, reviewed_by = ?, reviewed_at = NOW() WHERE id = ?', [status, note, req.user.id, p.id]);
    if (p.purpose === 'registration') await conn.query('UPDATE users SET status = ? WHERE id = ?', [status === 'approved' ? 'active' : 'rejected', p.user_id]); // old sign-up payments only
  });
  res.json({ ok: true, id: Number(req.params.id), status });
}));

module.exports = router;
