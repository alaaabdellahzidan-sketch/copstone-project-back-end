// Small helpers that turn database rows into the JSON the frontend receives.
const db = require('../db');
const crypto = require('crypto');

const photoUrl = (file) => (file ? `/uploads/photos/${file}` : null);

// Never include password_hash, phone or email of other people.
const publicUser = (u) => ({
  id: u.id,
  name: `${u.first_name} ${u.last_name}`.trim(),
  role: u.role,
  specialty: u.specialty || null,
  bio: u.bio || null,
  photoUrl: photoUrl(u.photo_path),
  avatar: u.avatar_emoji || null,
});

// The logged-in user sees a bit more about himself.
const privateUser = (u) => ({
  ...publicUser(u),
  firstName: u.first_name,
  lastName: u.last_name,
  email: u.email,
  phone: u.phone,
  status: u.status,
  examPassed: !!u.exam_passed,
});

// { teach: [...], learn: [...] } for one user.
async function skillsOf(userId) {
  const [rows] = await db.query('SELECT skill, kind FROM user_skills WHERE user_id = ? ORDER BY skill', [userId]);
  return {
    teach: rows.filter((r) => r.kind === 'teach').map((r) => r.skill),
    learn: rows.filter((r) => r.kind === 'learn').map((r) => r.skill),
  };
}

// Replace one kind of skills ('teach' or 'learn') for a user. Pass a connection to use inside a transaction.
async function setSkills(conn, userId, kind, list) {
  await conn.query('DELETE FROM user_skills WHERE user_id = ? AND kind = ?', [userId, kind]);
  if (list.length) {
    await conn.query('INSERT INTO user_skills (user_id, skill, kind) VALUES ?', [list.map((s) => [userId, s, kind])]);
  }
}

// Average rating + number of reviews for one user.
async function ratingOf(userId) {
  const [[r]] = await db.query('SELECT ROUND(AVG(rating),1) AS avg, COUNT(*) AS count FROM reviews WHERE reviewee_id = ?', [userId]);
  return { average: r.avg === null ? null : Number(r.avg), count: r.count };
}

// Free video room (no account needed). The random part makes the link hard to guess.
const newMeetingLink = (prefix) => `https://meet.jit.si/SkillSwapping-${prefix}-${crypto.randomBytes(5).toString('hex')}`;

// Run several queries as ONE unit: all succeed or none is saved.
async function transaction(fn) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = { publicUser, privateUser, skillsOf, setSkills, ratingOf, newMeetingLink, transaction, photoUrl };
