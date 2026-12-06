// Profiles, skills and reviews.
const express = require('express');
const fs = require('fs');
const path = require('path');
const db = require('../db');
const { HttpError, wrap, validationError } = require('../utils/httpError');
const { cleanSkills, bioProblem } = require('../utils/validators');
const { publicUser, privateUser, skillsOf, setSkills, ratingOf, transaction } = require('../utils/format');
const { auth } = require('../middleware/auth');
const { photoOnly, removeUploaded, DIRS } = require('../middleware/upload');

const router = express.Router();

// ----- my own profile -----

// Change bio and/or skills:  { bio?, teach?: ['React'], learn?: ['Python'] }
router.put('/me', auth, wrap(async (req, res) => {
  const { bio, teach, learn } = req.body;
  const errors = {};
  const teachList = teach === undefined ? undefined : cleanSkills(teach);
  const learnList = learn === undefined ? undefined : cleanSkills(learn);
  if (teachList === null) errors.teach = 'err_skills';
  if (learnList === null) errors.learn = 'err_skills';
  if (bio !== undefined && String(bio).trim()) {
    const v = String(bio).trim();
    errors.bio = v.length > 100 ? 'err_bio_gibberish' : bioProblem(v) || undefined;
    if (!errors.bio) delete errors.bio;
  }
  if (Object.keys(errors).length) throw validationError(errors);

  await transaction(async (conn) => {
    if (bio !== undefined) await conn.query('UPDATE users SET bio = ? WHERE id = ?', [String(bio).trim() || null, req.user.id]);
    if (teachList) await setSkills(conn, req.user.id, 'teach', teachList);
    if (learnList) await setSkills(conn, req.user.id, 'learn', learnList);
  });
  const [[user]] = await db.query('SELECT * FROM users WHERE id = ?', [req.user.id]);
  res.json({ ok: true, user: privateUser(user), skills: await skillsOf(user.id) });
}));

// Change profile photo (multipart, field name "photo", max 2 MB)
router.put('/me/photo', auth, photoOnly, wrap(async (req, res) => {
  if (!req.file) throw validationError({ photo: 'err_photo' });
  if (req.file.size > 2 * 1024 * 1024) {
    removeUploaded([req.file]);
    throw validationError({ photo: 'err_photo_size' });
  }
  const old = req.user.photo_path;
  await db.query('UPDATE users SET photo_path = ? WHERE id = ?', [req.file.filename, req.user.id]);
  if (old) fs.unlink(path.join(DIRS.photo, old), () => {});
  const [[user]] = await db.query('SELECT * FROM users WHERE id = ?', [req.user.id]);
  res.json({ ok: true, user: privateUser(user) });
}));

// ----- other people's profiles -----

// Public profile page (same data the "View Profile" button shows)
router.get('/:id(\\d+)', wrap(async (req, res) => {
  const [rows] = await db.query("SELECT * FROM users WHERE id = ? AND status = 'active' AND role <> 'admin'", [req.params.id]);
  if (!rows[0]) throw new HttpError(404, 'User not found', 'NOT_FOUND');
  const [courses] = await db.query(
    `SELECT c.id, c.name, c.emoji FROM course_instructors ci JOIN courses c ON c.id = ci.course_id WHERE ci.user_id = ?`, [req.params.id]);
  res.json({ ok: true, user: publicUser(rows[0]), skills: await skillsOf(rows[0].id), rating: await ratingOf(rows[0].id), courses });
}));

// ----- reviews -----

router.get('/:id(\\d+)/reviews', wrap(async (req, res) => {
  const [rows] = await db.query(
    `SELECT r.id, r.rating, r.comment, r.created_at, u.id AS uid, u.first_name, u.last_name, u.photo_path, u.avatar_emoji, u.role
       FROM reviews r JOIN users u ON u.id = r.reviewer_id
      WHERE r.reviewee_id = ? ORDER BY r.created_at DESC LIMIT 50`, [req.params.id]);
  res.json({
    ok: true,
    rating: await ratingOf(req.params.id),
    reviews: rows.map((r) => ({
      id: r.id, rating: r.rating, comment: r.comment, createdAt: r.created_at,
      reviewer: publicUser({ id: r.uid, first_name: r.first_name, last_name: r.last_name, photo_path: r.photo_path, avatar_emoji: r.avatar_emoji, role: r.role }),
    })),
  });
}));

// Add (or change) my review for someone.  { rating: 1-5, comment? }
// Allowed only if we really worked together: an accepted skill swap, or I am enrolled in a course they teach.
router.post('/:id(\\d+)/reviews', auth, wrap(async (req, res) => {
  const targetId = Number(req.params.id);
  if (targetId === req.user.id) throw new HttpError(400, 'You cannot review yourself', 'SELF_REVIEW');

  const rating = Number(req.body.rating);
  const comment = String(req.body.comment || '').trim();
  const errors = {};
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) errors.rating = 'err_rating';
  if (comment.length > 500) errors.comment = 'err_comment';
  if (Object.keys(errors).length) throw validationError(errors);

  const [target] = await db.query("SELECT id FROM users WHERE id = ? AND status = 'active' AND role <> 'admin'", [targetId]);
  if (!target[0]) throw new HttpError(404, 'User not found', 'NOT_FOUND');

  const [swap] = await db.query(
    `SELECT id FROM swap_requests WHERE status = 'accepted'
        AND ((from_user = ? AND to_user = ?) OR (from_user = ? AND to_user = ?)) LIMIT 1`,
    [req.user.id, targetId, targetId, req.user.id]);
  const [course] = await db.query(
    `SELECT 1 FROM enrollments e JOIN course_instructors ci ON ci.course_id = e.course_id
      WHERE e.user_id = ? AND ci.user_id = ? LIMIT 1`, [req.user.id, targetId]);
  if (!swap[0] && !course[0]) throw new HttpError(403, 'You can review people you swapped skills or studied with', 'NOT_ELIGIBLE');

  await db.query(
    `INSERT INTO reviews (reviewer_id, reviewee_id, rating, comment) VALUES (?,?,?,?)
     ON DUPLICATE KEY UPDATE rating = VALUES(rating), comment = VALUES(comment), created_at = CURRENT_TIMESTAMP`,
    [req.user.id, targetId, rating, comment || null]);
  res.status(201).json({ ok: true, rating: await ratingOf(targetId) });
}));

module.exports = router;
