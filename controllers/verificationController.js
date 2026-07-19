// ════════════════════════════════════════════════════════════
//  controllers/verificationController.js
//
//  AI-based identity verification, run on the appointment page
//  right before booking. Flow:
//
//    1. POST /appointment/verification/start
//       Applicant's already-typed-in appointment details go in;
//       Claude generates 4 questions (each with a correct answer
//       + 3 plausible-but-wrong options) built ONLY from that data.
//       Only the questions + shuffled MCQ options go back to the
//       browser — never the correct answers.
//
//    2. POST /appointment/verification/answer  (called 4 times)
//       Applicant answers either by MCQ click (exact match, checked
//       here) or by speaking (semantic match, checked via Claude).
//       One wrong answer fails the whole session immediately.
//
//    3. On the 4th correct answer, a one-time verification_token is
//       issued. appointmentController.bookAppointment() requires and
//       consumes this token before it will insert a booking — so the
//       frontend can never just claim "verified: true" on its own.
//
//  ⚠️ SESSION STORAGE: kept in-memory (a plain Map) for simplicity,
//  which is fine for a single-process local/internship deployment
//  but will NOT work across multiple server instances or survive a
//  restart. For real production use, swap this for Redis or a DB
//  table with the same shape (sessionId, questions, answered, token).
// ════════════════════════════════════════════════════════════

const crypto = require('crypto');
const { askClaudeForJSON } = require('../services/groqClient');

const SESSION_TTL_MS = 15 * 60 * 1000;   // 15 min to finish the 4 questions
const TOKEN_TTL_MS = 10 * 60 * 1000;     // 10 min to actually submit /book after passing

const sessions = new Map();   // sessionId -> session
const tokens = new Map();     // token -> { email, expiresAt, used }

// Periodic cleanup so this Map doesn't grow unbounded over a long-running process.
setInterval(() => {
  const now = Date.now();
  for (const [id, s] of sessions) if (s.expiresAt < now) sessions.delete(id);
  for (const [t, v] of tokens) if (v.expiresAt < now) tokens.delete(t);
}, 5 * 60 * 1000).unref();

function normalize(str) {
  return String(str || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Poora pool of appointment-form fields jo verification questions ke
// liye "askable" hai. Har baar in me se 4 ko RANDOMLY (server-side,
// Math.random() se — AI ki marzi par nahi) chuna jaata hai, isliye
// same applicant/same form ke liye bhi baar-baar alag combination ke
// sawaal aate hai, na ki hamesha wahi 4 hardcoded fields.
const ASKABLE_FIELDS = [
  { key: 'full_name', label: "the applicant's full name" },
  { key: 'purpose_of_visit', label: 'the purpose of the visit' },
  { key: 'destination_country', label: 'the destination country' },
  { key: 'appointment_country', label: 'the country of the appointment/consulate' },
  { key: 'appointment_centre', label: 'the appointment centre' },
  { key: 'appointment_date', label: 'the appointment date' },
  { key: 'slot_time', label: 'the appointment time slot' },
  { key: 'passport_issue', label: 'the passport issue date' },
  { key: 'passport_expiry', label: 'the passport expiry date' },
  { key: 'notes', label: 'any additional notes entered on the form' },
  { key: 'requested_services', label: 'the extra services requested' },
  // Mobile number aur full passport number jaan-boojh kar isme nahi hai —
  // digit-by-digit bolna/sunna TTS/voice mode ke liye bahut awkward hota hai.
];

function hasValue(v) {
  if (Array.isArray(v)) return v.length > 0;
  return v !== undefined && v !== null && String(v).trim() !== '';
}

// Applicant ne is form-submission me jo bhi fields bhari hai, unme se
// randomly `count` fields chunta hai — shuffle() Fisher-Yates hai, isliye
// yeh call-to-call genuinely different order/combination deta hai.
function pickRandomTargetFields(appointmentData, count = 4) {
  const available = ASKABLE_FIELDS.filter((f) => hasValue(appointmentData[f.key]));
  return shuffle(available).slice(0, Math.min(count, available.length));
}

// ── Trust-but-verify: AI-generated correctAnswer must actually match ──
// ── the real value from the applicant's form, field-by-field.        ──
const DATE_FIELDS = new Set(['appointment_date', 'passport_issue', 'passport_expiry']);

// Loosely parses a date in almost any common format ("2026-03-05",
// "March 5, 2026", "5 March 2026", "05/03/2026") into a plain
// YYYY-MM-DD string for comparison. Returns null if unparsable.
function toIsoDate(value) {
  if (!value) return null;
  const d = new Date(value);
  if (isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

// requested_services can be an array on our side but the AI will answer
// in plain text (e.g. "Passport renewal, Visa extension") — compare as
// normalized sets rather than exact strings.
function servicesMatch(realValue, aiAnswer) {
  const realList = (Array.isArray(realValue) ? realValue : String(realValue).split(','))
    .map((s) => normalize(s)).filter(Boolean);
  const aiList = String(aiAnswer).split(/,| and /i).map((s) => normalize(s)).filter(Boolean);
  if (realList.length === 0 || aiList.length === 0) return false;
  return realList.every((r) => aiList.some((a) => a.includes(r) || r.includes(a)));
}

// Core check: does the AI's correctAnswer for `fieldKey` actually match
// the real value the applicant typed in? Lenient enough to survive
// reasonable rephrasing/formatting, strict enough to catch a wrong field.
function valuesMatch(fieldKey, realValue, aiAnswer) {
  if (realValue === undefined || realValue === null || aiAnswer === undefined || aiAnswer === null) {
    return false;
  }

  if (fieldKey === 'requested_services') {
    return servicesMatch(realValue, aiAnswer);
  }

  const normReal = normalize(realValue);
  const normAi = normalize(aiAnswer);
  if (normReal === normAi) return true;

  if (DATE_FIELDS.has(fieldKey)) {
    const realIso = toIsoDate(realValue);
    const aiIso = toIsoDate(aiAnswer);
    if (realIso && aiIso && realIso === aiIso) return true;
    return false; // dates must match exactly (no fuzzy fallback — too risky)
  }

  // Fuzzy fallback for minor rephrasing on plain text fields only
  // (e.g. "United States" vs "USA" would still fail here on purpose —
  // if this matters, prefer fields with exact stored values instead).
  return normReal.length > 0 && (normAi.includes(normReal) || normReal.includes(normAi));
}

// Validates the whole AI response against the real data. Returns the
// questions re-ordered to exactly match targetFieldsInOrder, or throws
// if any field is missing/mismatched/wrong so the caller can retry.
function validateAndOrderQuestions(raw, targetFields, appointmentData) {
  const byField = new Map();
  for (const q of raw) {
    if (q && q.field) byField.set(normalize(q.field), q);
  }

  const ordered = [];
  for (const f of targetFields) {
    const q = byField.get(normalize(f.key));
    if (!q) {
      throw new Error(`AI response missing a question for field "${f.key}".`);
    }
    if (!valuesMatch(f.key, appointmentData[f.key], q.correctAnswer)) {
      throw new Error(
        `AI's correctAnswer for "${f.key}" doesn't match the real form data — rejecting to be safe.`
      );
    }
    ordered.push(q);
  }
  return ordered;
}

const QUESTION_GENERATION_MAX_ATTEMPTS = 2;

const QUESTION_SYSTEM_PROMPT = `
You generate identity-verification quiz questions for a visa appointment
booking system. You will be given a JSON object with two keys:
  - "targetFieldsInOrder": an array of exactly 4 field names, already
    chosen at random by the server — you must NOT choose different fields.
  - "data": an object holding the real value of each of those fields for
    this specific applicant.

Generate exactly 4 multiple-choice questions, ONE PER FIELD, in the SAME
ORDER as "targetFieldsInOrder": question 1 must be about
targetFieldsInOrder[0], question 2 about targetFieldsInOrder[1], and so on.

Rules:
- Each question must be about ONLY the one field it corresponds to, and
  answerable ONLY from the given data. Never invent facts not present in
  the data, and never ask about a field that isn't in targetFieldsInOrder.
- "correctAnswer" must be copied or simply derived from that field's value.
- Provide exactly 3 "distractors": plausible but definitely wrong values of
  the SAME type/format as the correct answer (e.g. if the correct answer is
  a date, distractors must be other plausible dates; if a country, other
  real countries). Distractors must never equal the correct answer or each
  other, and must never accidentally equal another field's true value.
- Keep each question short, natural, and friendly to a text-to-speech
  voice (a full sentence, not a fragment).
- Vary the exact wording/phrasing of questions between requests — don't
  always use the same sentence template for a given field.

Return ONLY a valid JSON object, nothing else — no markdown, no prose, no
code fences. It must look exactly like:
{"questions": [
  {"field": "...", "question": "...", "correctAnswer": "...", "distractors": ["...", "...", "..."]},
  ... (4 objects total, in the same order as targetFieldsInOrder)
]}
`.trim();

const VOICE_CHECK_SYSTEM_PROMPT = `
You check whether a spoken answer (converted from speech-to-text) matches
the correct answer to a verification question. Reply with ONLY JSON:
{"match": true} or {"match": false} — nothing else.

Be lenient about phrasing, casing, filler words, and speech-to-text quirks
(e.g. "for business" vs "business", "spain" vs "Spain", "the fifth of
March" vs "5 March"). Be strict about factual substance — if the spoken
answer names a different country, date, purpose, or person than the
correct answer, that is NOT a match.
`.trim();

async function generateQuestions(appointmentData) {
  // Har call par alag 4 fields — yahi wo "shuffle" hai jo pehle missing tha.
  const targetFields = pickRandomTargetFields(appointmentData, 4);

  if (targetFields.length < 4) {
    throw new Error(
      'Not enough appointment details are filled in yet to generate 4 verification questions.'
    );
  }

  const dataForQuestions = {};
  targetFields.forEach((f) => { dataForQuestions[f.key] = appointmentData[f.key]; });

  const payload = {
    targetFieldsInOrder: targetFields.map((f) => f.key),
    data: dataForQuestions,
  };

  let lastErr;
  for (let attempt = 1; attempt <= QUESTION_GENERATION_MAX_ATTEMPTS; attempt++) {
    let raw;
    try {
      raw = await askClaudeForJSON(QUESTION_SYSTEM_PROMPT, JSON.stringify(payload));

      if (!Array.isArray(raw) || raw.length !== 4) {
        throw new Error('AI did not return exactly 4 questions.');
      }
      for (const q of raw) {
        if (!q.question || !q.field || !q.correctAnswer || !Array.isArray(q.distractors) || q.distractors.length !== 3) {
          throw new Error('AI returned a malformed question.');
        }
      }

      // ⚠️ Trust-but-verify: don't just accept the AI's correctAnswer —
      // confirm it actually equals the real value from the applicant's
      // form for that field, before this ever becomes the source of
      // truth for grading someone's answer.
      return validateAndOrderQuestions(raw, targetFields, appointmentData);
    } catch (err) {
      lastErr = err;
      console.warn(
        `[verification:generateQuestions] attempt ${attempt}/${QUESTION_GENERATION_MAX_ATTEMPTS} failed:`,
        err.message
      );
    }
  }
  throw lastErr;
}

// ── POST /appointment/verification/start ─────────────────────────
async function startVerification(req, res) {
  const { email, full_name } = req.body || {};
  if (!email || !full_name) {
    return res.status(400).json({ error: 'Appointment details are incomplete — cannot start verification.' });
  }

  let rawQuestions;
  try {
    rawQuestions = await generateQuestions(req.body);
  } catch (err) {
    console.error('[verification:start] question generation failed:', err.message);
    if (err.message.includes('Not enough appointment details')) {
      return res.status(400).json({ error: err.message });
    }
    return res.status(502).json({ error: 'Could not generate verification questions right now. Please try again in a moment.' });
  }

  const sessionId = crypto.randomUUID();
  const questions = rawQuestions.map((q) => ({
    id: crypto.randomUUID(),
    question: q.question,
    correctAnswer: q.correctAnswer,
    options: shuffle([q.correctAnswer, ...q.distractors]),
  }));

  sessions.set(sessionId, {
    email: String(email).toLowerCase(),
    questions,
    answeredCorrectIds: new Set(),
    failed: false,
    verified: false,
    createdAt: Date.now(),
    expiresAt: Date.now() + SESSION_TTL_MS,
  });

  res.json({
    sessionId,
    questions: questions.map((q) => ({ id: q.id, question: q.question, options: q.options })),
  });
}

// ── POST /appointment/verification/answer ─────────────────────────
async function answerQuestion(req, res) {
  const { sessionId, questionId, mode, answer } = req.body || {};
  if (!sessionId || !questionId || !mode) {
    return res.status(400).json({ error: 'Missing sessionId, questionId, or mode.' });
  }

  const session = sessions.get(sessionId);
  if (!session || session.expiresAt < Date.now()) {
    sessions.delete(sessionId);
    return res.status(410).json({ error: 'Verification session expired. Please restart verification.' });
  }
  if (session.failed) {
    return res.status(409).json({ error: 'This verification session already failed. Please restart verification.' });
  }

  const question = session.questions.find((q) => q.id === questionId);
  if (!question) return res.status(404).json({ error: 'Unknown question for this session.' });
  if (session.answeredCorrectIds.has(questionId)) {
    return res.status(409).json({ error: 'This question was already answered.' });
  }

  let correct;
  if (mode === 'mcq') {
    // Exact match, checked server-side — the frontend never decides this itself.
    correct = normalize(answer) === normalize(question.correctAnswer);
  } else if (mode === 'voice') {
    try {
      const result = await askClaudeForJSON(
        VOICE_CHECK_SYSTEM_PROMPT,
        `Question: ${question.question}\nCorrect answer: ${question.correctAnswer}\nSpoken answer: ${answer}`
      );
      correct = result && result.match === true;
    } catch (err) {
      console.error('[verification:answer] voice check failed, falling back to fuzzy match:', err.message);
      // Fallback so a transient AI outage doesn't wrongly pass someone —
      // fall back to a strict containment check instead of auto-failing.
      correct = normalize(answer).includes(normalize(question.correctAnswer)) ||
                normalize(question.correctAnswer).includes(normalize(answer));
    }
  } else {
    return res.status(400).json({ error: 'mode must be "mcq" or "voice".' });
  }

  if (!correct) {
    session.failed = true;
    return res.json({ correct: false, verified: false, failed: true });
  }

  session.answeredCorrectIds.add(questionId);

  if (session.answeredCorrectIds.size === session.questions.length) {
    session.verified = true;
    const token = crypto.randomUUID();
    tokens.set(token, { email: session.email, expiresAt: Date.now() + TOKEN_TTL_MS, used: false });
    sessions.delete(sessionId); // done with this session either way
    return res.json({ correct: true, completed: true, verified: true, verificationToken: token });
  }

  res.json({ correct: true, completed: false });
}

// Used by appointmentController.bookAppointment() — one-time-use check.
function consumeVerificationToken(token, email) {
  if (!token) return false;
  const entry = tokens.get(token);
  if (!entry) return false;
  if (entry.used || entry.expiresAt < Date.now()) { tokens.delete(token); return false; }
  if (entry.email !== String(email || '').toLowerCase()) return false;

  entry.used = true;
  tokens.delete(token); // one-time use
  return true;
}

module.exports = { startVerification, answerQuestion, consumeVerificationToken };