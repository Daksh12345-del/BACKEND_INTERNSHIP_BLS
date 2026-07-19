// ════════════════════════════════════════════════════════════
//  utils/fileValidation.js
//
//  Previously ALLOWED_MIME_TYPES (and its matching extension list)
//  was declared inline, separately, in both userRoutes.js
//  (document upload) and adminRoutes.js (storage upload) — same
//  three file types, two places to update if that policy ever
//  changes. One definition now.
// ════════════════════════════════════════════════════════════

const ALLOWED_MIME_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png']);
const ALLOWED_EXTENSIONS = new Set(['pdf', 'jpg', 'jpeg', 'png']);

function getExtension(filename) {
  return (filename.split('.').pop() || '').toLowerCase();
}

// Checks BOTH the declared MIME type and the file extension. Neither
// alone is trustworthy (a client can lie about either), but a
// mismatch between the two — or either one falling outside the
// allowlist — is a good enough signal to reject the file. This is a
// basic content-type gate, not a substitute for server-side
// antivirus/content scanning if that's ever needed at higher stakes.
function isAllowedDocumentFile(file) {
  if (!file) return false;
  const ext = getExtension(file.originalname || '');
  return ALLOWED_EXTENSIONS.has(ext) && ALLOWED_MIME_TYPES.has(file.mimetype);
}

module.exports = { ALLOWED_MIME_TYPES, ALLOWED_EXTENSIONS, getExtension, isAllowedDocumentFile };
