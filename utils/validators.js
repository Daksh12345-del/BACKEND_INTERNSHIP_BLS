// ════════════════════════════════════════════════════════════
//  utils/validators.js
//
//  Small, dependency-free validation helpers. No new npm package
//  needed — just plain functions used across the route files.
// ════════════════════════════════════════════════════════════

// Standard, practical email check (not RFC-perfect, but catches
// every real mistake: missing @, missing domain, spaces, etc.)
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isValidEmail(email) {
  return typeof email === 'string' && EMAIL_RE.test(email.trim());
}

// Minimum password strength: at least 6 characters. (Kept simple on
// purpose — the real protection is bcrypt hashing + rate limiting,
// this is just a basic sanity check so no one signs up with "1".)
function isValidPassword(password) {
  return typeof password === 'string' && password.length >= 6;
}

// YYYY-MM-DD date string check, used for appointment_date /
// passport_issue / passport_expiry etc.
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidDateString(value) {
  return typeof value === 'string' && DATE_RE.test(value) && !isNaN(Date.parse(value));
}

module.exports = { isValidEmail, isValidPassword, isValidDateString };