// ════════════════════════════════════════════════════════════
//  config/env.js
//
//  Single source of truth for environment variables. Loaded once,
//  validated once, at process startup.
//
//  WHY THIS EXISTS:
//  Before this file, JWT_SECRET / ADMIN_JWT_SECRET / SUPABASE_* were
//  read directly from `process.env` in five different files, each
//  with its own (sometimes inconsistent) fallback logic — e.g. one
//  route signed admin tokens with `process.env.JWT_SECRET || 'temporary_secret_key'`
//  while authMiddleware verified them with `process.env.ADMIN_JWT_SECRET`.
//  Those two values are required to differ (see README §4), so that
//  admin login would issue a token that failed verification on the
//  very next request. Reading every secret from ONE validated object
//  instead of scattering `process.env.X` around the codebase makes
//  that class of bug structurally harder to reintroduce — there's
//  only one place to update, and a missing/misnamed var throws at
//  boot instead of failing silently at request time.
//
//  Fails LOUD: if a required variable is missing, the process throws
//  before it ever binds to a port. A server that "starts" but silently
//  signs tokens with a guessable fallback secret is worse than a
//  server that refuses to start.
// ════════════════════════════════════════════════════════════

// override: true — without this, dotenv will NOT overwrite a variable
// that's already set in the OS environment (Windows system/user env
// vars, a leftover `set DB_PASSWORD=...` in a terminal session, a
// PowerShell profile, etc). That means editing .env can silently do
// nothing if the same variable name already exists at the OS level —
// the old value wins with no warning. Forcing override makes .env the
// single source of truth, matching what this file already claims to be.
require('dotenv').config({ override: true });

const REQUIRED_VARS = [
  'DB_USER', 'DB_PASSWORD', 'DB_HOST', 'DB_PORT', 'DB_NAME',
  'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY',
  'JWT_SECRET', 'ADMIN_JWT_SECRET',
];

const missing = REQUIRED_VARS.filter((key) => !process.env[key]);

if (missing.length > 0) {
  throw new Error(
    `Missing required environment variable(s): ${missing.join(', ')}. ` +
    `Copy env.example to .env and fill in real values before starting the server.`
  );
}

if (process.env.JWT_SECRET === process.env.ADMIN_JWT_SECRET) {
  // Not just a style nit — if these ever match, an applicant token and
  // an admin token become interchangeable wherever the payload shape
  // happens to line up. Keeping them distinct is the whole point of
  // having two secrets in the first place.
  throw new Error(
    'JWT_SECRET and ADMIN_JWT_SECRET must be different values. ' +
    'Generate two separate random secrets — see README §3.2.'
  );
}

// Masked boot-time check — prints only the length and first/last
// character of DB_PASSWORD, never the real value. Use this to confirm
// the server is actually reading the password you think it's reading
// (e.g. after rotating it in Supabase) instead of guessing blind.
// Safe to delete once you've confirmed it matches.
const pw = process.env.DB_PASSWORD || '';
console.log(
  `[env] DB_PASSWORD loaded: length=${pw.length}, starts="${pw.slice(0, 2)}", ends="${pw.slice(-2)}"`
);

module.exports = {
  db: {
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    host: process.env.DB_HOST,
    port: process.env.DB_PORT,
    database: process.env.DB_NAME,
  },
  supabase: {
    url: process.env.SUPABASE_URL,
    serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
  },
  jwt: {
    userSecret: process.env.JWT_SECRET,
    userExpiry: '7d',
    adminSecret: process.env.ADMIN_JWT_SECRET,
    adminExpiry: '8h',
  },
  port: process.env.PORT || 5000,
  allowedOrigins: (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),
};