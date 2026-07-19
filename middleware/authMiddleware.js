// ════════════════════════════════════════════════════════════
//  middleware/authMiddleware.js
//  Verifies every request to a protected admin route carries a
//  valid admin JWT. Missing/invalid/expired → 401 before the
//  request reaches any database logic.
//
//  Reads the secret from config/env.js rather than process.env
//  directly — env.js already validated at boot that
//  ADMIN_JWT_SECRET is set AND differs from JWT_SECRET, so this
//  file no longer needs its own fallback/guard logic.
// ════════════════════════════════════════════════════════════

const jwt = require('jsonwebtoken');
const env = require('../config/env');

function verifyAdminToken(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'No login token provided. Please log in again.' });
  }

  const token = authHeader.split(' ')[1];

  try {
    req.admin = jwt.verify(token, env.jwt.adminSecret);
    next();
  } catch (e) {
    return res.status(401).json({ error: 'Session expired or invalid. Please log in again.' });
  }
}

module.exports = verifyAdminToken;
