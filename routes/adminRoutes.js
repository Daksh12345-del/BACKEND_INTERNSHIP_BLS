const express = require('express');
const multer = require('multer');
const { createClient } = require('@supabase/supabase-js');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// Server-side Supabase client using the SERVICE ROLE key.
// This key must NEVER be sent to the browser — that's the whole point of
// moving these calls behind this backend route file.
const supabaseAdmin = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

// ─────────────────────────────────────────────────────────────
//  Allowlists — only these tables / storage buckets can be touched
//  through this generic proxy. Add new ones here as the admin panel
//  grows; anything not listed is rejected with 400.
// ─────────────────────────────────────────────────────────────
const ALLOWED_TABLES = new Set([
  'admin_users',
  'appointment_settings',
  'countries',
  'states',
  'cities',
  'counters',
  'time_slots',
  'blocked_dates',
  'appointments',
  'visa_applications',
  'applicant_documents',
  'document_types_config',
  'document_types_translations',
  'site_languages',
]);

const ALLOWED_BUCKETS = new Set(['applicant-documents']);

function checkTable(req, res, next) {
  if (!ALLOWED_TABLES.has(req.params.table)) {
    return res.status(400).json({ error: { message: `Table not allowed: ${req.params.table}` } });
  }
  next();
}

// Query params reserved for our own use — everything else on the query
// string is treated as a PostgREST-style filter, e.g. ?status=eq.active
const RESERVED_PARAMS = new Set(['select', 'order', 'limit', 'single', 'maybeSingle', 'onConflict']);

// Applies col=op.value filters (supports repeated keys, e.g. two filters
// on the same column like appointment_date=gte.X&appointment_date=lte.Y —
// Express/qs turns repeated query keys into an array automatically).
function applyFilters(query, reqQuery) {
  Object.entries(reqQuery).forEach(([key, rawVal]) => {
    if (RESERVED_PARAMS.has(key)) return;
    const vals = Array.isArray(rawVal) ? rawVal : [rawVal];
    vals.forEach((v) => {
      const val = String(v);
      if (val.startsWith('eq.')) query = query.eq(key, val.slice(3));
      else if (val.startsWith('neq.')) query = query.neq(key, val.slice(4));
      else if (val.startsWith('gte.')) query = query.gte(key, val.slice(4));
      else if (val.startsWith('lte.')) query = query.lte(key, val.slice(4));
      else if (val.startsWith('gt.')) query = query.gt(key, val.slice(3));
      else if (val.startsWith('lt.')) query = query.lt(key, val.slice(3));
      else if (val.startsWith('cs.')) {
        const inner = val.slice(3).replace(/^\{|\}$/g, '');
        query = query.contains(key, inner.split(',').filter(Boolean));
      } else {
        query = query.eq(key, val);
      }
    });
  });
  return query;
}

// ─────────────────────────────────────────────────────────────
//  Generic table CRUD — mirrors the PostgREST-style calls the admin
//  panel used to make straight to Supabase, just moved server-side.
// ─────────────────────────────────────────────────────────────

// GET /api/admin/db/:table?select=...&col=eq.val&order=col.desc&limit=10
router.get('/db/:table', checkTable, async (req, res) => {
  try {
    let query = supabaseAdmin.from(req.params.table).select(req.query.select || '*');
    query = applyFilters(query, req.query);
    if (req.query.order) {
      const [col, dir] = String(req.query.order).split('.');
      query = query.order(col, { ascending: dir !== 'desc' });
    }
    if (req.query.limit) query = query.limit(Number(req.query.limit));

    const { data, error } = await query;
    if (error) return res.status(400).json({ error: { message: error.message } });

    const result = (req.query.single || req.query.maybeSingle) && Array.isArray(data)
      ? (data[0] || null)
      : data;
    res.json({ data: result, error: null });
  } catch (e) {
    res.status(500).json({ error: { message: e.message } });
  }
});

// POST /api/admin/db/:table  (body: object or array)  — insert
// POST /api/admin/db/:table?onConflict=col1,col2       — upsert
router.post('/db/:table', checkTable, async (req, res) => {
  try {
    let query = supabaseAdmin.from(req.params.table);
    query = req.query.onConflict
      ? query.upsert(req.body, { onConflict: req.query.onConflict })
      : query.insert(req.body);

    const { data, error } = await query.select();
    if (error) return res.status(400).json({ error: { message: error.message } });
    res.json({ data, error: null });
  } catch (e) {
    res.status(500).json({ error: { message: e.message } });
  }
});

// PATCH /api/admin/db/:table?col=eq.val  (body: fields to update)
router.patch('/db/:table', checkTable, async (req, res) => {
  try {
    let query = supabaseAdmin.from(req.params.table).update(req.body);
    query = applyFilters(query, req.query);

    const { data, error } = await query.select();
    if (error) return res.status(400).json({ error: { message: error.message } });
    res.json({ data, error: null });
  } catch (e) {
    res.status(500).json({ error: { message: e.message } });
  }
});

// DELETE /api/admin/db/:table?col=eq.val
router.delete('/db/:table', checkTable, async (req, res) => {
  try {
    let query = supabaseAdmin.from(req.params.table).delete();
    query = applyFilters(query, req.query);

    const { error } = await query;
    if (error) return res.status(400).json({ error: { message: error.message } });
    res.json({ data: null, error: null });
  } catch (e) {
    res.status(500).json({ error: { message: e.message } });
  }
});

// ─────────────────────────────────────────────────────────────
//  Storage — file upload + signed URLs for the Document Checklist tab.
//  (multer parses the multipart body; express.json() handles the JSON one.)
// ─────────────────────────────────────────────────────────────

// POST /api/admin/storage/:bucket/upload   (multipart: file, path, upsert)
router.post('/storage/:bucket/upload', upload.single('file'), async (req, res) => {
  try {
    if (!ALLOWED_BUCKETS.has(req.params.bucket)) {
      return res.status(400).json({ error: { message: `Bucket not allowed: ${req.params.bucket}` } });
    }
    if (!req.file) return res.status(400).json({ error: { message: 'No file provided' } });
    const path = req.body.path;
    if (!path) return res.status(400).json({ error: { message: 'path is required' } });

    const { error } = await supabaseAdmin.storage
      .from(req.params.bucket)
      .upload(path, req.file.buffer, {
        upsert: req.body.upsert !== 'false',
        contentType: req.file.mimetype || undefined,
      });

    if (error) return res.status(400).json({ error: { message: error.message } });
    res.json({ data: { path }, error: null });
  } catch (e) {
    res.status(500).json({ error: { message: e.message } });
  }
});

// POST /api/admin/storage/:bucket/signed-url   (body: { path, expirySeconds })
router.post('/storage/:bucket/signed-url', express.json(), async (req, res) => {
  try {
    if (!ALLOWED_BUCKETS.has(req.params.bucket)) {
      return res.status(400).json({ error: { message: `Bucket not allowed: ${req.params.bucket}` } });
    }
    const { path, expirySeconds } = req.body;
    if (!path) return res.status(400).json({ error: { message: 'path is required' } });

    const { data, error } = await supabaseAdmin.storage
      .from(req.params.bucket)
      .createSignedUrl(path, expirySeconds || 300);

    if (error) return res.status(400).json({ error: { message: error.message } });
    res.json({ data, error: null });
  } catch (e) {
    res.status(500).json({ error: { message: e.message } });
  }
});

module.exports = router;