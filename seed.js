// "npm run seed"            -> creates the admin account + the exam questions (needed).
// "npm run seed -- --demo"  -> also adds demo teachers/learners/sessions so the site is not empty (for testing only).
// Safe to run more than once: it skips what already exists.
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const config = require('./config');
const db = require('./db');

const DEMO = process.argv.includes('--demo');
const DEMO_PASSWORD = 'Demo@12345';

// name, emoji, role, bio, specialty, teach[], learn[], courses[]
const DEMO_USERS = [
  ['Ahmed Sami', '👨‍💻', 'teacher', 'Full-Stack developer with 8 years experience.', 'Web Development', ['JavaScript', 'React', 'Node.js', 'MongoDB'], ['Machine Learning'], ['web-dev']],
  ['Nour Ibrahim', '👩‍🔬', 'teacher', 'AI researcher with a PhD.', 'Machine Learning', ['Python', 'TensorFlow', 'ML', 'Deep Learning'], ['Figma'], ['ml']],
  ['Lina Hassan', '👩‍🎨', 'teacher', 'Professional UX designer.', 'UI/UX Design', ['Figma', 'UI Design', 'UX Research'], ['ML'], ['ux']],
  ['Sara Moustafa', '👩‍💼', 'teacher', 'Data analyst.', 'Data Science', ['Python', 'Pandas', 'SQL', 'Tableau', 'Power BI'], ['TensorFlow'], ['data']],
  ['Mariam Adel', '👩‍⚕️', 'teacher', 'Clinical pharmacist.', 'Pharmacy', ['Pharmacology', 'Clinical Pharmacy'], [], ['pharmacy']],
  ['Hana Salem', '🧑‍⚕️', 'teacher', 'Registered nurse with clinical experience.', 'Nursing', ['Patient Care', 'Nursing Fundamentals'], [], ['nursing']],
  ['Khaled Farouk', '👨‍💼', 'teacher', 'Cybersecurity expert.', 'Cybersecurity', ['Ethical Hacking', 'Penetration Testing'], [], ['cyber']],
  ['Omar Khalil', '👨‍💻', 'learner', 'Front-end developer who loves making React simple.', null, ['React', 'TypeScript'], ['Python'], []],
  ['Youssef Nasser', '👨‍💼', 'learner', 'Digital marketer specialised in SEO and analytics.', null, ['Marketing', 'SEO', 'Analytics'], ['Data Science'], []],
];

async function seedAdmin() {
  const email = config.admin.email.toLowerCase();
  const [rows] = await db.query('SELECT id FROM users WHERE email = ?', [email]);
  if (rows.length) return console.log(`Admin already exists: ${email}`);
  const hash = await bcrypt.hash(config.admin.password, 10);
  await db.query(
    "INSERT INTO users (first_name, last_name, email, phone, password_hash, role, status) VALUES ('Site','Admin',?,'01000000000',?,'admin','active')",
    [email, hash]);
  console.log(`Admin created: ${email}  (password from ADMIN_PASSWORD in .env)`);
}

async function seedQuestions() {
  const list = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'database', 'exam_questions.json'), 'utf8'));
  const [result] = await db.query(
    'INSERT IGNORE INTO exam_questions (skill, level, topic, question, correct, wrong1, wrong2, wrong3) VALUES ?',
    [list.map((q) => [q.skill, q.level, q.topic, q.question, q.correct, q.wrong[0], q.wrong[1], q.wrong[2]])]);
  console.log(`Exam questions: ${result.affectedRows} added (${list.length} in file).`);
}

async function seedDemo() {
  const hash = await bcrypt.hash(DEMO_PASSWORD, 10);
  let added = 0;
  for (const [name, emoji, role, bio, specialty, teach, learn, courses] of DEMO_USERS) {
    const [first, ...rest] = name.split(' ');
    const email = `${first}.${rest.join('')}@demo.edu`.toLowerCase();
    const [exists] = await db.query('SELECT id FROM users WHERE email = ?', [email]);
    if (exists.length) continue;
    const [u] = await db.query(
      `INSERT INTO users (first_name, last_name, email, phone, password_hash, role, status, specialty, bio, avatar_emoji, exam_passed)
       VALUES (?,?,?,?,?,?, 'active', ?,?,?, ?)`,
      [first, rest.join(' '), email, '01012345678', hash, role, specialty, bio, emoji, role === 'teacher' ? 1 : 0]);
    const skills = [...teach.map((s) => [u.insertId, s, 'teach']), ...learn.map((s) => [u.insertId, s, 'learn'])];
    if (skills.length) await db.query('INSERT INTO user_skills (user_id, skill, kind) VALUES ?', [skills]);
    for (const c of courses) await db.query('INSERT IGNORE INTO course_instructors (course_id, user_id) VALUES (?,?)', [c, u.insertId]);
    added++;
  }
  console.log(`Demo users: ${added} added (login with <first>.<last>@demo.edu / ${DEMO_PASSWORD}, e.g. ahmed.sami@demo.edu).`);

  const [[count]] = await db.query('SELECT COUNT(*) AS n FROM live_sessions');
  if (count.n === 0) {
    const [[ahmed]] = await db.query("SELECT id FROM users WHERE email = 'ahmed.sami@demo.edu'");
    const [[lina]] = await db.query("SELECT id FROM users WHERE email = 'lina.hassan@demo.edu'");
    const now = Date.now(), MIN = 60000;
    const sessions = [
      [ahmed.id, 'مقدمة في React Hooks', 'Intro to React Hooks', now - 10 * MIN, 60],
      [lina.id, 'ورشة Figma Auto Layout', 'Figma Auto Layout Workshop', now + 60 * MIN, 45],
      [ahmed.id, 'جلسة أسئلة وأجوبة في JavaScript', 'JavaScript Q&A', now + 24 * 60 * MIN, 60],
    ];
    for (const [host, ar, en, start, dur] of sessions) {
      await db.query(
        'INSERT INTO live_sessions (host_id, title_ar, title_en, starts_at, duration_min, meeting_link) VALUES (?,?,?,?,?,?)',
        [host, ar, en, new Date(start), dur, `https://meet.jit.si/SkillSwapping-demo-${start}`]);
    }
    console.log('Demo live sessions: 3 added.');
  }
}

(async () => {
  await seedAdmin();
  await seedQuestions();
  if (DEMO) await seedDemo();
  await db.end();
})().catch((err) => {
  console.error('Seed failed: ' + err.message);
  process.exit(1);
});
