// Skill swap: matches, requests (send / accept / reject), booking a session, and chat messages.
const express = require('express');
const db = require('../db');
const { HttpError, wrap, validationError } = require('../utils/httpError');
const { publicUser, skillsOf, newMeetingLink } = require('../utils/format');
const { auth } = require('../middleware/auth');
const { requirePaid } = require('../utils/paywall');

const router = express.Router();
router.use(auth); // everything here needs a logged-in user

const lower = (arr) => arr.map((s) => s.toLowerCase());

// ---------- MATCHES ----------
// Score (0-100) = 70% "does he teach what I want to learn?" + 30% "does he want to learn what I teach?"
router.get('/matches', wrap(async (req, res) => {
  const mine = await skillsOf(req.user.id);
  const myLearn = lower(mine.learn);
  const myTeach = lower(mine.teach);

  const [users] = await db.query("SELECT * FROM users WHERE status = 'active' AND role <> 'admin' AND id <> ?", [req.user.id]);
  const [skillRows] = await db.query(
    "SELECT us.user_id, us.skill, us.kind FROM user_skills us JOIN users u ON u.id = us.user_id WHERE u.status = 'active' AND u.id <> ?", [req.user.id]);

  const matches = [];
  for (const u of users) {
    const theirs = skillRows.filter((s) => s.user_id === u.id);
    const theirTeach = theirs.filter((s) => s.kind === 'teach').map((s) => s.skill);
    const theirLearn = theirs.filter((s) => s.kind === 'learn').map((s) => s.skill);

    const canTeachMe = theirTeach.filter((s) => myLearn.includes(s.toLowerCase()));
    const wantFromMe = theirLearn.filter((s) => myTeach.includes(s.toLowerCase()));
    const forward = myLearn.length ? canTeachMe.length / myLearn.length : 0;
    const reverse = theirLearn.length ? wantFromMe.length / theirLearn.length : 0;
    const percent = Math.round(forward * 70 + reverse * 30);
    if (percent === 0) continue;

    matches.push({
      user: publicUser(u), percent,
      teaches: theirTeach, learns: theirLearn,
      canTeachMe, wantFromMe,
    });
  }
  matches.sort((a, b) => b.percent - a.percent);
  res.json({ ok: true, matches });
}));

// ---------- REQUESTS ----------

// Send a request.  { toUserId, teachSkill, learnSkill, message? }
router.post('/requests', wrap(async (req, res) => {
  await requirePaid(req.user, 'swap'); // learners pay once to use skill swapping
  const toUserId = Number(req.body.toUserId);
  const teachSkill = String(req.body.teachSkill || '').trim();
  const learnSkill = String(req.body.learnSkill || '').trim();
  const message = String(req.body.message || '').trim();

  const errors = {};
  if (!teachSkill || teachSkill.length > 60) errors.teachSkill = 'err_skills';
  if (!learnSkill || learnSkill.length > 60) errors.learnSkill = 'err_skills';
  if (message.length > 300) errors.message = 'err_comment';
  if (Object.keys(errors).length) throw validationError(errors);
  if (!toUserId || toUserId === req.user.id) throw new HttpError(400, 'Choose another member', 'BAD_TARGET');

  const [target] = await db.query("SELECT id FROM users WHERE id = ? AND status = 'active' AND role <> 'admin'", [toUserId]);
  if (!target[0]) throw new HttpError(404, 'User not found', 'NOT_FOUND');

  const [existing] = await db.query(
    `SELECT id FROM swap_requests WHERE status IN ('pending','accepted')
       AND ((from_user = ? AND to_user = ?) OR (from_user = ? AND to_user = ?)) LIMIT 1`,
    [req.user.id, toUserId, toUserId, req.user.id]);
  if (existing[0]) throw new HttpError(409, 'There is already an open request with this member', 'REQUEST_EXISTS');

  const [r] = await db.query(
    'INSERT INTO swap_requests (from_user, to_user, teach_skill, learn_skill, message) VALUES (?,?,?,?,?)',
    [req.user.id, toUserId, teachSkill, learnSkill, message || null]);
  res.status(201).json({ ok: true, id: r.insertId, status: 'pending' });
}));

// My requests.  ?box=incoming (default) | outgoing
router.get('/requests', wrap(async (req, res) => {
  const outgoing = req.query.box === 'outgoing';
  const [rows] = await db.query(
    `SELECT r.*, u.id AS uid, u.first_name, u.last_name, u.photo_path, u.avatar_emoji, u.role, u.specialty
       FROM swap_requests r JOIN users u ON u.id = ${outgoing ? 'r.to_user' : 'r.from_user'}
      WHERE ${outgoing ? 'r.from_user' : 'r.to_user'} = ? ORDER BY r.created_at DESC`, [req.user.id]);
  res.json({
    ok: true,
    requests: rows.map((r) => ({
      id: r.id, status: r.status, message: r.message, createdAt: r.created_at,
      // "offers" = what the SENDER teaches, "wants" = what the SENDER wants to learn (same words as the frontend)
      offers: r.teach_skill, wants: r.learn_skill,
      other: publicUser({ id: r.uid, first_name: r.first_name, last_name: r.last_name, photo_path: r.photo_path, avatar_emoji: r.avatar_emoji, role: r.role, specialty: r.specialty }),
    })),
  });
}));

// Load one request and check that I am one of the two people.
async function myRequest(id, userId) {
  const [rows] = await db.query('SELECT * FROM swap_requests WHERE id = ?', [id]);
  const r = rows[0];
  if (!r || (r.from_user !== userId && r.to_user !== userId)) throw new HttpError(404, 'Request not found', 'NOT_FOUND');
  return r;
}

// Accept / reject (receiver) or cancel (sender).  { status: 'accepted' | 'rejected' | 'cancelled' }
router.patch('/requests/:id', wrap(async (req, res) => {
  const r = await myRequest(req.params.id, req.user.id);
  const status = req.body.status;
  if (!['accepted', 'rejected', 'cancelled'].includes(status)) throw new HttpError(400, 'status must be accepted, rejected or cancelled', 'VALIDATION');
  if (r.status !== 'pending') throw new HttpError(409, 'This request was already answered', 'ALREADY_ANSWERED');
  if (status === 'cancelled' && r.from_user !== req.user.id) throw new HttpError(403, 'Only the sender can cancel', 'FORBIDDEN');
  if (status !== 'cancelled' && r.to_user !== req.user.id) throw new HttpError(403, 'Only the receiver can answer', 'FORBIDDEN');

  await db.query('UPDATE swap_requests SET status = ?, responded_at = NOW() WHERE id = ?', [status, r.id]);
  res.json({ ok: true, id: r.id, status });
}));

// ---------- BOOKING ----------
// Either person can book a time once the request is accepted.  { startsAt: '2026-12-01T17:00:00Z' }
router.post('/requests/:id/bookings', wrap(async (req, res) => {
  await requirePaid(req.user, 'swap');
  const r = await myRequest(req.params.id, req.user.id);
  if (r.status !== 'accepted') throw new HttpError(409, 'The request must be accepted first', 'NOT_ACCEPTED');
  const when = new Date(req.body.startsAt);
  if (Number.isNaN(when.getTime())) throw validationError({ when: 'live_err_when' });
  if (when.getTime() <= Date.now()) throw validationError({ when: 'live_err_past' });

  const link = newMeetingLink(`swap${r.id}`);
  try {
    const [b] = await db.query('INSERT INTO bookings (request_id, booked_by, starts_at, meeting_link) VALUES (?,?,?,?)', [r.id, req.user.id, when, link]);
    res.status(201).json({ ok: true, id: b.insertId, startsAt: when.toISOString(), meetingLink: link });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') throw new HttpError(409, 'This time is already booked', 'SLOT_TAKEN');
    throw err;
  }
}));

router.get('/requests/:id/bookings', wrap(async (req, res) => {
  const r = await myRequest(req.params.id, req.user.id);
  const [rows] = await db.query('SELECT id, booked_by, starts_at, meeting_link FROM bookings WHERE request_id = ? ORDER BY starts_at', [r.id]);
  res.json({ ok: true, bookings: rows.map((b) => ({ id: b.id, bookedBy: b.booked_by, startsAt: new Date(b.starts_at).toISOString(), meetingLink: b.meeting_link })) });
}));

// ---------- MESSAGES (chat between the two people of an accepted request) ----------

async function chatRequest(id, userId) {
  const r = await myRequest(id, userId);
  if (r.status !== 'accepted') throw new HttpError(409, 'Chat opens after the request is accepted', 'NOT_ACCEPTED');
  return r;
}

// ?after=<last message id you already have>  -> only newer messages (easy polling every few seconds)
router.get('/requests/:id/messages', wrap(async (req, res) => {
  const r = await chatRequest(req.params.id, req.user.id);
  const after = Number(req.query.after) || 0;
  const [rows] = await db.query('SELECT id, sender_id, body, created_at, read_at FROM messages WHERE request_id = ? AND id > ? ORDER BY id LIMIT 200', [r.id, after]);
  await db.query('UPDATE messages SET read_at = NOW() WHERE request_id = ? AND sender_id <> ? AND read_at IS NULL', [r.id, req.user.id]);
  res.json({ ok: true, messages: rows.map((m) => ({ id: m.id, senderId: m.sender_id, mine: m.sender_id === req.user.id, body: m.body, createdAt: m.created_at, read: !!m.read_at })) });
}));

router.post('/requests/:id/messages', wrap(async (req, res) => {
  const r = await chatRequest(req.params.id, req.user.id);
  const body = String(req.body.body || '').trim();
  if (!body || body.length > 1000) throw validationError({ body: 'err_message' });
  const [m] = await db.query('INSERT INTO messages (request_id, sender_id, body) VALUES (?,?,?)', [r.id, req.user.id, body]);
  res.status(201).json({ ok: true, id: m.insertId });
}));

// How many unread messages do I have (for a badge in the navbar)
router.get('/unread-count', wrap(async (req, res) => {
  const [[row]] = await db.query(
    `SELECT COUNT(*) AS n FROM messages m JOIN swap_requests r ON r.id = m.request_id
      WHERE m.read_at IS NULL AND m.sender_id <> ? AND (r.from_user = ? OR r.to_user = ?)`, [req.user.id, req.user.id, req.user.id]);
  res.json({ ok: true, unread: row.n });
}));

module.exports = router;
