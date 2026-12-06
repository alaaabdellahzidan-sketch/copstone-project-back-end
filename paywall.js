// Learners pay for skill swapping (once) and for each live session. Teachers and the admin never pay.
const db = require('../db');
const { HttpError } = require('./httpError');

async function requirePaid(user, purpose, refId = null) {
  if (user.role !== 'learner') return;
  const [rows] = await db.query(
    'SELECT status FROM payments WHERE user_id = ? AND purpose = ? AND ref_id <=> ? ORDER BY (status = \'approved\') DESC, id DESC LIMIT 1',
    [user.id, purpose, refId]);
  const status = rows[0] && rows[0].status;
  if (status === 'approved') return;
  if (status === 'pending_review') throw new HttpError(402, 'Your payment is being reviewed', 'PAYMENT_PENDING');
  throw new HttpError(402, 'Payment required', 'PAYMENT_REQUIRED');
}

module.exports = { requirePaid };
