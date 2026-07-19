const env = require('./config/env'); // validates all required vars first — throws before anything else runs if misconfigured
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const pool = require('./db');
const { generalLimiter } = require('./middleware/rateLimiter');

const app = express();

// ── Security headers (clickjacking, MIME-sniffing, etc.) ──────────
app.use(helmet());

// ── CORS — only allow the frontend domain(s) listed in .env ───────
app.use(cors({
  origin: function (origin, callback) {
    // Allow requests with no origin (curl, Postman, server-to-server)
    if (!origin) return callback(null, true);
    if (env.allowedOrigins.length === 0) {
      // Fail CLOSED, not open — an empty ALLOWED_ORIGINS should never
      // silently mean "allow everyone."
      return callback(new Error('CORS not configured — set ALLOWED_ORIGINS in .env'));
    }
    if (env.allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error('Not allowed by CORS'));
  },
}));

app.use(express.json());

// General rate limit — safety net across the whole API against
// scraping/abuse. Login routes have their own stricter limiter too.
app.use('/api', generalLimiter);

app.get('/api/test', async (req, res) => {
  try {
    const result = await pool.query('SELECT NOW()');
    res.json({ message: 'Database connected!', time: result.rows[0] });
  } catch (err) {
    console.error('[DB test error]', err);
    res.status(500).json({ error: 'Database connection failed.' });
  }
});

app.use('/api/users', require('./routes/userRoutes'));
app.use('/api/admin', require('./routes/adminRoutes'));

// ── Global error handler — catches anything that slipped past a
// route's own try/catch, and any CORS rejection above. Never sends
// raw error details (stack traces, DB messages) to the client — only
// logs them server-side.
app.use((err, req, res, next) => {
  console.error('[Unhandled error]', err);
  if (res.headersSent) return next(err);
  res.status(err.status || 500).json({ error: 'Something went wrong. Please try again.' });
});

app.listen(env.port, () => console.log(`Server running on port ${env.port}`));
