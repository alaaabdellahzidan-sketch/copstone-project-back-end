// Server-side copies of the frontend checks (never trust the browser only).
// Every function returns error KEYS like 'err_email' - the same keys the frontend already translates
// into its 6 languages - so the frontend can simply show t(errors.email).

const BLOCKED_DOMAINS = ['gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'live.com', 'icloud.com', 'aol.com', 'protonmail.com'];
const SPECIALTIES = ['Web Development', 'Python Programming', 'Data Science', 'Machine Learning', 'UI/UX Design', 'Cybersecurity', 'Mobile Development', 'DevOps', 'Pharmacy', 'Nursing'];
const MAX_SKILLS = 6;
const BIO_MAX = 100;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const NAME_RE = /^[\p{L}\p{M}]+(?:[ '’-][\p{L}\p{M}]+)*$/u;
const BIO_CHARS = /^[\p{L}\p{M} .,!?'’()\-–:؛،؟]*$/u;
const INSTAPAY_RE = /^[A-Za-z0-9._-]{3,}@[A-Za-z]{3,}$/;

const isName = (s, max) => {
  const v = String(s || '').trim();
  return v.replace(/[^\p{L}]/gu, '').length >= 2 && v.length <= max && NAME_RE.test(v);
};

const isUniversityEmail = (email) => {
  if (!email.includes('@')) return false;
  const d = email.split('@')[1].toLowerCase();
  if (!d.includes('.') || BLOCKED_DOMAINS.includes(d)) return false;
  return [/\.edu$/, /\.edu\.\w+$/, /\.ac\.\w+$/, /uni\./, /university/, /college/].some((p) => p.test(d));
};

// "+20 101 234 5678" / "0101-234-5678" -> "01012345678"
const normalizePhone = (s) => String(s || '').replace(/[\s\-()]/g, '').replace(/^\+?20/, '0');

// Returns '' when the bio is fine, otherwise an error key.
const bioProblem = (s) => {
  const v = String(s || '').trim();
  if (/\p{N}/u.test(v)) return 'err_bio_digits';
  if (!BIO_CHARS.test(v)) return 'err_bio_chars';
  const words = v.split(/[\s.,!?'’()\-–:؛،؟]+/).filter(Boolean);
  if (words.some((w) => /\p{Script=Arabic}/u.test(w) && /\p{Script=Latin}/u.test(w))) return 'err_bio_mixed';
  if (/(\p{L})\1{3,}/u.test(v) || words.some((w) => w.length > 20)) return 'err_bio_gibberish';
  if (v.replace(/[^\p{L}]/gu, '').length < 10) return 'err_bio_short';
  return '';
};

// Skills list -> cleaned array of unique strings, or null if invalid.
const cleanSkills = (list) => {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) return null;
  const out = [...new Set(list.map((x) => String(x).trim()).filter(Boolean))];
  if (out.length > MAX_SKILLS || out.some((s) => s.length > 60)) return null;
  return out;
};

// role: 'learner' | 'teacher'. hasPhoto: true when a photo file was uploaded.
function validateAccount(a, role, hasPhoto) {
  const e = {};
  const email = String(a.email || '').trim();
  const phone = String(a.phone || '').trim();
  const digits = phone.replace(/\D/g, '');
  const pass = String(a.password || '');

  if (!String(a.firstName || '').trim()) e.fname = 'err_fname';
  else if (!isName(a.firstName, 20)) e.fname = 'err_fname_chars';
  if (!String(a.lastName || '').trim()) e.lname = 'err_lname';
  else if (!isName(a.lastName, 25)) e.lname = 'err_lname_chars';

  if (!email) e.email = 'err_email_req';
  else if (email.length > 150 || !EMAIL_RE.test(email)) e.email = 'err_email';
  else if (role === 'teacher' && (a.emailType || 'university') === 'university' && !isUniversityEmail(email)) e.email = 'err_uni';

  if (!phone) e.phone = 'err_phone_req';
  else if (!/^\+?[\d\s\-()]+$/.test(phone) || digits.length < 7 || digits.length > 15) e.phone = 'err_phone';

  if (!pass) e.pass = 'err_pass_req';
  else if (pass.length < 8 || pass.length > 72 || !/\d/.test(pass) || !/[^A-Za-z0-9]/.test(pass)) e.pass = 'err_pass';

  if (role === 'teacher') {
    if (!SPECIALTIES.includes(a.specialty)) e.spec = 'err_spec';
    if (!String(a.bio || '').trim()) e.bio = 'err_bio';
    else if (String(a.bio).trim().length > BIO_MAX) e.bio = 'err_bio_gibberish';
    else if (bioProblem(a.bio)) e.bio = bioProblem(a.bio);
    if (!hasPhoto) e.photo = 'err_photo';
  }
  return e;
}

// Same rules as validatePayment() in the frontend payment.js. Returns { errors, clean }.
function validatePayment(p) {
  const e = {};
  const method = p && p.method;
  const kinds = { fawry: 'fawry', vodafone: 'wallet', etisalat: 'wallet', instapay: 'instapay' };
  const prefix = { vodafone: '010', etisalat: '011' };
  if (!kinds[method]) return { errors: { pay_method: 'err_pay_method' } };

  const raw = String(p.senderAccount || '').trim();
  let sender = null;
  if (kinds[method] === 'wallet') {
    sender = normalizePhone(raw);
    if (!sender) e.pay_sender = 'err_pay_sender_req';
    else if (!new RegExp(`^${prefix[method]}\\d{8}$`).test(sender)) e.pay_sender = method === 'vodafone' ? 'err_pay_vf' : 'err_pay_et';
  }
  if (kinds[method] === 'instapay') {
    if (!raw) e.pay_sender = 'err_pay_sender_req';
    else if (INSTAPAY_RE.test(raw)) sender = raw.toLowerCase();
    else if (/^01[0125]\d{8}$/.test(normalizePhone(raw))) sender = normalizePhone(raw);
    else e.pay_sender = 'err_pay_ip';
  }
  const ref = String(p.transactionRef || '').trim();
  if (!ref) e.pay_ref = 'err_pay_ref_req';
  else if (!/^[A-Za-z0-9]{6,25}$/.test(ref)) e.pay_ref = 'err_pay_ref';

  return { errors: e, clean: { method, sender, ref } };
}

module.exports = { SPECIALTIES, MAX_SKILLS, validateAccount, validatePayment, cleanSkills, bioProblem, isName, isUniversityEmail, normalizePhone };
