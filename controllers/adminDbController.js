const bcrypt = require('bcrypt');
const supabaseAdmin = require('../config/supabaseClient');

// Only these tables can be touched through the generic proxy.
// Add new ones here as the admin panel grows; anything not listed
// is rejected with 400 by the checkTable middleware below.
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

function checkTable(req, res, next) {
  if (!ALLOWED_TABLES.has(req.params.table)) {
    return res.status(400).json({ error: `Table not allowed: ${req.params.table}` });
  }
  next();
}

// Query params reserved for our own use — everything else on the
// query string is treated as a PostgREST-style filter, e.g. ?status=eq.active
const RESERVED_PARAMS = new Set(['select', 'order', 'limit', 'single', 'maybeSingle', 'onConflict']);

// Applies col=op.value filters (supports repeated keys, e.g. two
// filters on the same column like appointment_date=gte.X&appointment_date=lte.Y —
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

// admin_users passwords must NEVER be stored in plain text. This
// proxy is generic (any allowed table), so we special-case
// admin_users and hash any incoming `password` field before it
// reaches the database — closing the gap where admins added/edited
// through the panel (which goes through this generic insert/update)
// would otherwise bypass hashing entirely. rehash-admins.js was only
// ever a one-time fix for pre-existing rows; it never covered admins
// created after that script ran.
async function hashPasswordIfPresent(row) {
  if (typeof row.password === 'string' && row.password.length > 0 && !row.password.startsWith('$2')) {
    return { ...row, password: await bcrypt.hash(row.password, 10) };
  }
  return row;
}

async function getTable(req, res) {
  let selectCols = req.query.select || '*';
  if (req.params.table === 'admin_users') {
    selectCols = (selectCols === '*')
      ? 'email, position, last_login'
      : selectCols.split(',').map((c) => c.trim()).filter((c) => c !== 'password').join(',');
  }

  let query = supabaseAdmin.from(req.params.table).select(selectCols);
  query = applyFilters(query, req.query);
  if (req.query.order) {
    const [col, dir] = String(req.query.order).split('.');
    query = query.order(col, { ascending: dir !== 'desc' });
  }

  // Default + max cap so a request with no `limit` param can't pull
  // the entire table in one go as data grows. Explicit limit still
  // allowed, capped at 1000 to prevent an accidental (or malicious)
  // huge query.
  const requestedLimit = req.query.limit ? Number(req.query.limit) : 200;
  const safeLimit = Math.min(Math.max(requestedLimit, 1), 1000);
  query = query.limit(safeLimit);

  const { data, error } = await query;
  if (error) return res.status(400).json({ error: error.message });

  const result = (req.query.single || req.query.maybeSingle) && Array.isArray(data)
    ? (data[0] || null)
    : data;
  res.json({ data: result, error: null });
}

async function insertIntoTable(req, res) {
  let body = req.body;

  if (req.params.table === 'admin_users') {
    body = Array.isArray(body)
      ? await Promise.all(body.map(hashPasswordIfPresent))
      : await hashPasswordIfPresent(body);
  }

  let query = supabaseAdmin.from(req.params.table);
  query = req.query.onConflict
    ? query.upsert(body, { onConflict: req.query.onConflict })
    : query.insert(body);

  const { data, error } = await query.select();
  if (error) return res.status(400).json({ error: error.message });
  res.json({ data, error: null });
}

async function updateTable(req, res) {
  let body = req.body;

  if (req.params.table === 'admin_users') {
    body = await hashPasswordIfPresent(body);
  }

  let query = supabaseAdmin.from(req.params.table).update(body);
  query = applyFilters(query, req.query);

  const { data, error } = await query.select();
  if (error) return res.status(400).json({ error: error.message });
  res.json({ data, error: null });
}

async function deleteFromTable(req, res) {
  let query = supabaseAdmin.from(req.params.table).delete();
  query = applyFilters(query, req.query);

  const { error } = await query;
  if (error) return res.status(400).json({ error: error.message });
  res.json({ data: null, error: null });
}

module.exports = { checkTable, getTable, insertIntoTable, updateTable, deleteFromTable };
