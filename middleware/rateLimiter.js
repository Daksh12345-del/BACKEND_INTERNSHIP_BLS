// ════════════════════════════════════════════════════════════
//  middleware/rateLimiter.js
//
//  Two limiters:
//  - loginLimiter: strict, only for /login and /signup routes.
//    Stops brute-force password guessing.
//  - generalLimiter: looser, applied to the whole API as a safety
//    net against scraping/abuse.
// ════════════════════════════════════════════════════════════

const rateLimit = require('express-rate-limit');

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 8,                    // 8 attempts per IP per window
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Please try again in a few minutes.' },
});

const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,                  // generous — just stops runaway scripts/scrapers
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: { message: 'Too many requests. Please slow down.' } },
});

module.exports = { loginLimiter, generalLimiter };