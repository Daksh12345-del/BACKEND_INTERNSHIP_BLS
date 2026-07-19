// ════════════════════════════════════════════════════════════
//  controllers/authController.js
//  Applicant signup / login / OTP-login. Extracted from userRoutes.js
//  so the route file only wires paths to handlers, and the handlers
//  are unit-testable in isolation (no Express req/res mocking needed
//  beyond the handler's own signature).
// ════════════════════════════════════════════════════════════

const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const pool = require('../db');
const env = require('../config/env');
const supabaseAdmin = require('../config/supabaseClient');
const { isValidEmail, isValidPassword } = require('../utils/validators');

// Same message for "no such user" and "wrong password" — using two
// different messages would let an attacker enumerate which emails
// are registered. Kept as one shared constant so login and any
// future auth route stay consistent on purpose, not by coincidence.
const INVALID_LOGIN_MSG = 'Email ya password galat hai.';

function signUserToken(payload) {
  return jwt.sign(payload, env.jwt.userSecret, { expiresIn: env.jwt.userExpiry });
}

async function signup(req, res) {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'Email aur password dono zaroori hain' });
  }
  if (!isValidEmail(email)) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }
  if (!isValidPassword(password)) {
    return res.status(400).json({ error: 'Password kam se kam 6 characters ka hona chahiye.' });
  }

  const existingUser = await pool.query(
    'SELECT 1 FROM user_accounts WHERE email = $1',
    [email.toLowerCase()]
  );
  if (existingUser.rows.length > 0) {
    return res.status(400).json({ error: 'Ye email pehle se registered hai' });
  }

  const hashedPassword = await bcrypt.hash(password, 10);
  const newUser = await pool.query(
    'INSERT INTO user_accounts (email, password) VALUES ($1, $2) RETURNING id, email, created_at',
    [email.toLowerCase(), hashedPassword]
  );

  res.status(201).json({ message: 'Signup successful!', user: newUser.rows[0] });
}

async function login(req, res) {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'Email aur password dono zaroori hain' });
  }
  if (!isValidEmail(email)) {
    return res.status(400).json({ error: 'Please enter a valid email address.' });
  }

  const result = await pool.query(
    'SELECT id, email, password FROM user_accounts WHERE email = $1',
    [email.toLowerCase()]
  );
  if (result.rows.length === 0) {
    return res.status(400).json({ error: INVALID_LOGIN_MSG });
  }

  const user = result.rows[0];
  const isMatch = await bcrypt.compare(password, user.password);
  if (!isMatch) {
    return res.status(400).json({ error: INVALID_LOGIN_MSG });
  }

  const token = signUserToken({ id: user.id, email: user.email });
  res.json({ message: 'Login successful!', token, user: { id: user.id, email: user.email } });
}

// Exchanges a verified Supabase OTP session for our own JWT. We never
// trust the frontend's word for who logged in — the Supabase access
// token is re-verified server-side first, and only then do we issue
// a token (same secret, same shape as password login) so every
// protected route downstream only ever has to check one kind of token.
async function otpLogin(req, res) {
  const { supabaseAccessToken } = req.body;

  if (!supabaseAccessToken) {
    return res.status(400).json({ error: 'supabaseAccessToken zaroori hai' });
  }

  const { data: userData, error } = await supabaseAdmin.auth.getUser(supabaseAccessToken);
  if (error || !userData || !userData.user || !userData.user.email) {
    return res.status(401).json({ error: 'Invalid or expired OTP session. Please log in again.' });
  }

  const email = userData.user.email.toLowerCase();
  const token = signUserToken({ id: null, email });

  res.json({ message: 'Login successful!', token, user: { email } });
}

module.exports = { signup, login, otpLogin };
