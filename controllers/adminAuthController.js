const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const env = require('../config/env');
const supabaseAdmin = require('../config/supabaseClient');
const { isValidEmail } = require('../utils/validators');

// ════════════════════════════════════════════════════════════
//  BUG FIX: the original adminRoutes.js signed this token with
//  `process.env.JWT_SECRET || 'temporary_secret_key'` — the
//  APPLICANT secret — while authMiddleware.js verified admin
//  tokens with `process.env.ADMIN_JWT_SECRET`. Since the two
//  secrets are required to differ (README §3.2, enforced now in
//  config/env.js), every admin login issued a token that failed
//  verification on the very next protected admin request — a
//  401 immediately after a successful login. Signing with
//  `env.jwt.adminSecret` here is the actual fix; config/env.js's
//  startup check (JWT_SECRET !== ADMIN_JWT_SECRET) is what makes
//  this class of mismatch throw at boot instead of surfacing only
//  when an admin tries to use the panel.
// ════════════════════════════════════════════════════════════
async function login(req, res) {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required.' });
  }
  if (!isValidEmail(email)) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }

  const { data: rows, error } = await supabaseAdmin
    .from('admin_users')
    .select('email, password, position')
    .eq('email', email.toLowerCase());

  if (error) {
    return res.status(500).json({ error: 'Could not connect to the database. Please try again.' });
  }

  const admin = (rows && rows.length > 0) ? rows[0] : null;
  if (!admin) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }

  const isMatch = await bcrypt.compare(password, admin.password);
  if (!isMatch) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }

  // Fire-and-forget, but no longer silent on failure — a failed
  // last_login update is harmless to the login flow itself, so we
  // still don't block the response on it, but it's worth a log line
  // if it ever does fail instead of vanishing into an empty .catch().
  supabaseAdmin.from('admin_users')
    .update({ last_login: new Date().toISOString() })
    .eq('email', email.toLowerCase())
    .then(({ error: updateError }) => {
      if (updateError) console.error('[admin last_login update failed]', updateError);
    });

  const token = jwt.sign(
    { email: admin.email, position: admin.position },
    env.jwt.adminSecret,
    { expiresIn: env.jwt.adminExpiry }
  );

  res.json({ message: 'Login successful', token, position: admin.position || '' });
}

module.exports = { login };
