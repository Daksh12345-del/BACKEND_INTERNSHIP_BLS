// ════════════════════════════════════════════════════════════
//  utils/asyncHandler.js
//
//  Wraps an async route/controller function so a thrown error or
//  rejected promise is caught, logged once, and turned into a
//  generic 500 — instead of every handler needing its own
//  try/catch/console.error/res.status(500) boilerplate.
//
//  Previously this exact function was copy-pasted into both
//  userRoutes.js and adminRoutes.js. One copy now; both route
//  files import it.
//
//  Handlers that need custom cleanup on failure (e.g. a DB
//  transaction that must ROLLBACK) still keep their own try/catch
//  for that cleanup step, then `throw err` afterwards so this
//  wrapper's logging + response still applies.
// ════════════════════════════════════════════════════════════

function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch((err) => {
      console.error(`[${req.method} ${req.originalUrl}]`, err);
      if (res.headersSent) return next(err);
      res.status(500).json({ error: 'Something went wrong. Please try again.' });
    });
  };
}

module.exports = asyncHandler;
