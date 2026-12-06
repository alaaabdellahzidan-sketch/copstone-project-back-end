// Teacher exam. The server picks the questions, checks the answers and decides pass/fail,
// so nobody can pass by editing the JavaScript in the browser.
//
//   POST /api/exam/start                 -> { attemptId, questions: [{ position, question, options }] }  (no answers inside)
//   POST /api/exam/:id/answer            -> { position, choice }  answers one question, replies { correct, correctIndex }
//   POST /api/exam/:id/finish            -> { score, total, percent, passed }
const express = require('express');
const db = require('../db');
const { HttpError, wrap, validationError } = require('../utils/httpError');
const { transaction } = require('../utils/format');
const { auth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(auth, requireRole('teacher'));

const PASS_PERCENT = 75;
const MAX_MINUTES = 30; // an attempt must be finished within 30 minutes
const MEDICAL = ['Pharmacy', 'Nursing'];
const MIX = { easy: 4, medium: 3, hard: 3 }; // medical exam: 10 questions

const shuffle = (a) => {
  const r = [...a];
  for (let i = r.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [r[i], r[j]] = [r[j], r[i]];
  }
  return r;
};

router.post('/start', wrap(async (req, res) => {
  const user = req.user;
  if (user.exam_passed) throw new HttpError(409, 'You already passed the exam', 'ALREADY_PASSED');

  const skill = user.specialty || 'General Teaching';
  const bank = MEDICAL.includes(skill) ? skill : 'General';
  const [all] = await db.query('SELECT * FROM exam_questions WHERE skill = ?', [bank]);
  if (!all.length) throw new HttpError(500, 'No exam questions found. Run "npm run seed".', 'NO_QUESTIONS');

  let picked;
  if (bank === 'General') picked = shuffle(all).slice(0, 10);
  else picked = shuffle(Object.entries(MIX).flatMap(([lv, n]) => shuffle(all.filter((q) => q.level === lv)).slice(0, n)));

  const questions = picked.map((q, i) => {
    const options = shuffle([{ text: q.correct, ok: true }, ...[q.wrong1, q.wrong2, q.wrong3].map((t) => ({ text: t, ok: false }))]);
    return {
      position: i,
      question: q.question.replace('{skill}', skill),
      options: options.map((o) => o.text),
      correctIndex: options.findIndex((o) => o.ok),
    };
  });

  const attemptId = await transaction(async (conn) => {
    const [a] = await conn.query('INSERT INTO exam_attempts (user_id, skill, total) VALUES (?,?,?)', [user.id, skill, questions.length]);
    await conn.query(
      'INSERT INTO exam_attempt_questions (attempt_id, position, question, options_json, correct_index) VALUES ?',
      [questions.map((q) => [a.insertId, q.position, q.question, JSON.stringify(q.options), q.correctIndex])]);
    return a.insertId;
  });

  res.status(201).json({
    ok: true, attemptId, skill, passPercent: PASS_PERCENT, secondsPerQuestion: 60,
    questions: questions.map(({ position, question, options }) => ({ position, question, options })),
  });
}));

// Load an attempt that belongs to me and is still open.
async function openAttempt(id, userId) {
  const [rows] = await db.query('SELECT * FROM exam_attempts WHERE id = ? AND user_id = ?', [id, userId]);
  const a = rows[0];
  if (!a) throw new HttpError(404, 'Exam attempt not found', 'NOT_FOUND');
  if (a.finished_at) throw new HttpError(409, 'This attempt is already finished', 'ALREADY_FINISHED');
  if (Date.now() - new Date(a.started_at).getTime() > MAX_MINUTES * 60 * 1000) throw new HttpError(409, 'The exam time is over', 'EXAM_EXPIRED');
  return a;
}

// choice = 0..3, or -1 when the 60 seconds ran out
router.post('/:id/answer', wrap(async (req, res) => {
  const a = await openAttempt(req.params.id, req.user.id);
  const position = Number(req.body.position);
  const choice = Number(req.body.choice);
  if (!Number.isInteger(position) || !Number.isInteger(choice) || choice < -1 || choice > 3) throw validationError({ choice: 'err_answer' });

  const [rows] = await db.query('SELECT correct_index, chosen_index FROM exam_attempt_questions WHERE attempt_id = ? AND position = ?', [a.id, position]);
  if (!rows[0]) throw new HttpError(404, 'Question not found', 'NOT_FOUND');
  if (rows[0].chosen_index !== null) throw new HttpError(409, 'You already answered this question', 'ALREADY_ANSWERED');

  await db.query('UPDATE exam_attempt_questions SET chosen_index = ? WHERE attempt_id = ? AND position = ?', [choice, a.id, position]);
  res.json({ ok: true, correct: choice === rows[0].correct_index, correctIndex: rows[0].correct_index });
}));

router.post('/:id/finish', wrap(async (req, res) => {
  const a = await openAttempt(req.params.id, req.user.id);
  const [[row]] = await db.query('SELECT SUM(chosen_index = correct_index) AS score FROM exam_attempt_questions WHERE attempt_id = ?', [a.id]);
  const score = Number(row.score) || 0;
  const percent = Math.round((score / a.total) * 100);
  const passed = percent >= PASS_PERCENT;

  await transaction(async (conn) => {
    await conn.query('UPDATE exam_attempts SET score = ?, passed = ?, finished_at = NOW() WHERE id = ?', [score, passed ? 1 : 0, a.id]);
    if (passed) {
      await conn.query('UPDATE users SET exam_passed = 1 WHERE id = ?', [req.user.id]);
      // Same rule as the frontend: medical teachers join only their own specialty's course, others join all non-medical courses.
      if (MEDICAL.includes(a.skill)) {
        await conn.query('INSERT IGNORE INTO course_instructors (course_id, user_id) SELECT id, ? FROM courses WHERE spec = ?', [req.user.id, a.skill]);
      } else {
        await conn.query("INSERT IGNORE INTO course_instructors (course_id, user_id) SELECT id, ? FROM courses WHERE category <> 'medical'", [req.user.id]);
      }
    }
  });
  res.json({ ok: true, score, total: a.total, percent, passed });
}));

module.exports = router;
