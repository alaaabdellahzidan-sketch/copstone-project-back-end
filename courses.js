// Courses list/search, enroll, bookmarks.
const express = require('express');
const db = require('../db');
const { HttpError, wrap } = require('../utils/httpError');
const { auth } = require('../middleware/auth');

const router = express.Router();

const courseJson = (c, instructors) => ({
  id: c.id, name: c.name, category: c.category, spec: c.spec, level: c.level,
  priceType: c.price_type, priceUsd: Number(c.price_usd), hours: c.hours,
  rating: Number(c.rating), students: c.students,
  emoji: c.emoji, gradient: c.gradient, imageUrl: c.image_url,
  instructors: instructors || [],
});

// Adds the instructors list to a list of course rows (one extra query for all of them).
async function withInstructors(rows) {
  if (!rows.length) return [];
  const [inst] = await db.query(
    `SELECT ci.course_id, u.id, u.first_name, u.last_name, u.bio, u.avatar_emoji, u.photo_path
       FROM course_instructors ci JOIN users u ON u.id = ci.user_id
      WHERE ci.course_id IN (?) AND u.status = 'active' ORDER BY u.id`, [rows.map((r) => r.id)]);
  return rows.map((c) => courseJson(c, inst.filter((i) => i.course_id === c.id).map((i) => ({
    id: i.id, name: `${i.first_name} ${i.last_name}`, bio: i.bio, avatar: i.avatar_emoji,
    photoUrl: i.photo_path ? `/uploads/photos/${i.photo_path}` : null,
  }))));
}

// GET /api/courses?q=react&category=dev&spec=Pharmacy&level=beginner,advanced&price=free&rating=4
router.get('/', wrap(async (req, res) => {
  const { q, category, spec, level, price, rating } = req.query;
  const where = [];
  const args = [];
  if (q && String(q).trim()) {
    const like = `%${String(q).trim().toLowerCase()}%`;
    where.push(`(LOWER(c.name) LIKE ? OR c.category LIKE ? OR EXISTS (
      SELECT 1 FROM course_instructors ci JOIN users u ON u.id = ci.user_id
       WHERE ci.course_id = c.id AND LOWER(CONCAT(u.first_name,' ',u.last_name)) LIKE ?))`);
    args.push(like, like, like);
  }
  if (category && category !== 'all') { where.push('c.category = ?'); args.push(category); }
  if (spec) { where.push('c.spec = ?'); args.push(spec); }
  const list = (v) => String(v).split(',').filter(Boolean);
  if (level) { where.push('c.level IN (?)'); args.push(list(level)); }
  if (price) { where.push('c.price_type IN (?)'); args.push(list(price)); }
  if (rating) { where.push('c.rating >= ?'); args.push(Number(rating) || 0); }

  const [rows] = await db.query(
    `SELECT c.* FROM courses c ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY c.students DESC`, args);
  res.json({ ok: true, courses: await withInstructors(rows) });
}));

// My courses / my saved courses (must be written BEFORE "/:id")
router.get('/me/enrollments', auth, wrap(async (req, res) => {
  const [rows] = await db.query(
    'SELECT c.* FROM enrollments e JOIN courses c ON c.id = e.course_id WHERE e.user_id = ? ORDER BY e.created_at DESC', [req.user.id]);
  res.json({ ok: true, courses: await withInstructors(rows) });
}));

router.get('/me/bookmarks', auth, wrap(async (req, res) => {
  const [rows] = await db.query(
    'SELECT c.* FROM bookmarks b JOIN courses c ON c.id = b.course_id WHERE b.user_id = ? ORDER BY b.created_at DESC', [req.user.id]);
  res.json({ ok: true, courses: await withInstructors(rows) });
}));

router.get('/:id', wrap(async (req, res) => {
  const [rows] = await db.query('SELECT * FROM courses WHERE id = ?', [req.params.id]);
  if (!rows[0]) throw new HttpError(404, 'Course not found', 'NOT_FOUND');
  res.json({ ok: true, course: (await withInstructors(rows))[0] });
}));

async function mustExist(id) {
  const [rows] = await db.query('SELECT id FROM courses WHERE id = ?', [id]);
  if (!rows[0]) throw new HttpError(404, 'Course not found', 'NOT_FOUND');
}

router.post('/:id/enroll', auth, wrap(async (req, res) => {
  await mustExist(req.params.id);
  await db.query('INSERT IGNORE INTO enrollments (user_id, course_id) VALUES (?, ?)', [req.user.id, req.params.id]);
  res.status(201).json({ ok: true, enrolled: true });
}));

router.post('/:id/bookmark', auth, wrap(async (req, res) => {
  await mustExist(req.params.id);
  await db.query('INSERT IGNORE INTO bookmarks (user_id, course_id) VALUES (?, ?)', [req.user.id, req.params.id]);
  res.status(201).json({ ok: true, bookmarked: true });
}));

router.delete('/:id/bookmark', auth, wrap(async (req, res) => {
  await db.query('DELETE FROM bookmarks WHERE user_id = ? AND course_id = ?', [req.user.id, req.params.id]);
  res.json({ ok: true, bookmarked: false });
}));

module.exports = router;
