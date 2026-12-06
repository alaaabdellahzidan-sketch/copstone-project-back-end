// Live sessions. Each one has a meeting link (free Jitsi room by default, or a link the teacher pastes).
// The link is only given to logged-in users when they press "join" (not in the public list).
const express = require('express');
const db = require('../db');
const { HttpError, wrap, validationError } = require('../utils/httpError');
const { newMeetingLink } = require('../utils/format');
const { auth, optionalAuth, requireRole } = require('../middleware/auth');
const { requirePaid } = require('../utils/paywall');

const router = express.Router();
const MIN = 60 * 1000;
const DURATIONS = [30, 45, 60, 90];
const JOIN_EARLY_MIN = 10; // can open the room 10 minutes before the start

const statusOf = (s, now = Date.now()) => {
  const start = new Date(s.starts_at).getTime();
  return now < start ? 'upcoming' : now < start + s.duration_min * MIN ? 'live' : 'ended';
};

// Upcoming + live sessions. Works without login; if logged in we also say which ones I asked a reminder for.
router.get('/', optionalAuth, wrap(async (req, res) => {
  const [rows] = await db.query(
    `SELECT s.*, u.first_name, u.last_name, u.avatar_emoji,
            (SELECT COUNT(*) FROM live_participants p WHERE p.session_id = s.id) AS people,
            ${req.user ? '(SELECT COUNT(*) FROM live_reminders r WHERE r.session_id = s.id AND r.user_id = ?)' : '0'} AS reminded
       FROM live_sessions s JOIN users u ON u.id = s.host_id
      WHERE DATE_ADD(s.starts_at, INTERVAL s.duration_min MINUTE) > NOW()
      ORDER BY s.starts_at`, req.user ? [req.user.id] : []);
  res.json({
    ok: true,
    sessions: rows.map((s) => ({
      id: s.id, titleAr: s.title_ar, titleEn: s.title_en,
      host: { id: s.host_id, name: `${s.first_name} ${s.last_name}`, avatar: s.avatar_emoji },
      startsAt: new Date(s.starts_at).toISOString(), durationMin: s.duration_min,
      status: statusOf(s), people: s.people, reminded: !!s.reminded,
    })),
  });
}));

// Teacher schedules a session.  { title, startsAt, durationMin, meetingLink? }
router.post('/', auth, requireRole('teacher', 'admin'), wrap(async (req, res) => {
  const title = String(req.body.title || '').trim();
  const when = req.body.startsAt ? new Date(req.body.startsAt) : null;
  const duration = Number(req.body.durationMin || 60);
  const custom = String(req.body.meetingLink || '').trim();

  const errors = {};
  if (title.length < 3 || title.length > 150) errors.title = 'live_err_title';
  if (!when || Number.isNaN(when.getTime())) errors.when = 'live_err_when';
  else if (when.getTime() <= Date.now()) errors.when = 'live_err_past';
  if (!DURATIONS.includes(duration)) errors.durationMin = 'live_err_dur';
  if (custom && !/^https:\/\/[^\s]{4,240}$/.test(custom)) errors.meetingLink = 'err_link';
  if (Object.keys(errors).length) throw validationError(errors);
  if (req.user.role === 'teacher' && !req.user.exam_passed) throw new HttpError(403, 'Pass the teacher exam first', 'EXAM_REQUIRED');

  const link = custom || newMeetingLink('live');
  const [r] = await db.query(
    'INSERT INTO live_sessions (host_id, title_ar, title_en, starts_at, duration_min, meeting_link) VALUES (?,?,?,?,?,?)',
    [req.user.id, title, title, when, duration, link]);
  res.status(201).json({ ok: true, id: r.insertId, meetingLink: link });
}));

async function getSession(id) {
  const [rows] = await db.query('SELECT * FROM live_sessions WHERE id = ?', [id]);
  if (!rows[0]) throw new HttpError(404, 'Session not found', 'NOT_FOUND');
  return rows[0];
}

// Join: returns the meeting link (only while the session is live, or 10 minutes before it starts)
router.post('/:id/join', auth, wrap(async (req, res) => {
  const s = await getSession(req.params.id);
  const start = new Date(s.starts_at).getTime();
  const now = Date.now();
  if (now > start + s.duration_min * MIN) throw new HttpError(409, 'This session has ended', 'SESSION_ENDED');
  await requirePaid(req.user, 'live', s.id); // learners pay for each live session (can pay before it starts)
  if (now < start - JOIN_EARLY_MIN * MIN) throw new HttpError(409, 'This session has not started yet', 'NOT_STARTED');
  await db.query('INSERT IGNORE INTO live_participants (session_id, user_id) VALUES (?, ?)', [s.id, req.user.id]);
  res.json({ ok: true, meetingLink: s.meeting_link });
}));

router.put('/:id/reminder', auth, wrap(async (req, res) => {
  const s = await getSession(req.params.id);
  await db.query('INSERT IGNORE INTO live_reminders (session_id, user_id) VALUES (?, ?)', [s.id, req.user.id]);
  res.json({ ok: true, reminded: true });
}));

router.delete('/:id/reminder', auth, wrap(async (req, res) => {
  await db.query('DELETE FROM live_reminders WHERE session_id = ? AND user_id = ?', [req.params.id, req.user.id]);
  res.json({ ok: true, reminded: false });
}));

module.exports = router;
