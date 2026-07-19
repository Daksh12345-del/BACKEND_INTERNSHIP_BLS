// ════════════════════════════════════════════════════════════
//  middleware/userAuthMiddleware.js
//  Same pattern as authMiddleware.js, for logged-in applicants.
//  Fixes the IDOR issue where /visa/application/:email,
//  /appointment/registration/:email and /appointment/check-booked/:email
//  could be called by anyone with just an email in the URL, with
//  no proof the caller owns that email/account — the ownership
//  check itself lives in each controller, comparing req.user.email
//  (set here from the verified token) against the URL param.
// ════════════════════════════════════════════════════════════

const jwt = require('jsonwebtoken');
const env = require('../config/env');

function verifyUserToken(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Login required. Please log in again.' });
  }

  const token = authHeader.split(' ')[1];

  try {
    req.user = jwt.verify(token, env.jwt.userSecret);
    next();
  } catch (e) {
    return res.status(401).json({ error: 'Session expired or invalid. Please log in again.' });
  }
}

module.exports = verifyUserToken;
