const supabaseAdmin = require('../config/supabaseClient');
const { isAllowedDocumentFile } = require('../utils/fileValidation');

const ALLOWED_BUCKETS = new Set(['applicant-documents']);

async function uploadToStorage(req, res) {
  if (!ALLOWED_BUCKETS.has(req.params.bucket)) {
    return res.status(400).json({ error: `Bucket not allowed: ${req.params.bucket}` });
  }
  if (!req.file) return res.status(400).json({ error: 'No file provided' });
  if (!isAllowedDocumentFile(req.file)) {
    return res.status(400).json({ error: 'Only PDF, JPG, and PNG files are allowed.' });
  }

  const path = req.body.path;
  if (!path) return res.status(400).json({ error: 'path is required' });

  const { error } = await supabaseAdmin.storage
    .from(req.params.bucket)
    .upload(path, req.file.buffer, {
      upsert: req.body.upsert !== 'false',
      contentType: req.file.mimetype || undefined,
    });
  if (error) return res.status(400).json({ error: error.message });

  res.json({ data: { path }, error: null });
}

async function getSignedUrl(req, res) {
  if (!ALLOWED_BUCKETS.has(req.params.bucket)) {
    return res.status(400).json({ error: `Bucket not allowed: ${req.params.bucket}` });
  }
  const { path, expirySeconds } = req.body;
  if (!path) return res.status(400).json({ error: 'path is required' });

  const { data, error } = await supabaseAdmin.storage
    .from(req.params.bucket)
    .createSignedUrl(path, expirySeconds || 300);
  if (error) return res.status(400).json({ error: error.message });

  res.json({ data, error: null });
}

module.exports = { uploadToStorage, getSignedUrl };
