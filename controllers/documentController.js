const pool = require('../db');
const supabaseAdmin = require('../config/supabaseClient');
const { isAllowedDocumentFile, getExtension } = require('../utils/fileValidation');

const DOC_BUCKET = 'applicant-documents';

async function getDocumentTypes(req, res) {
  const { appliesTo } = req.query; // e.g. ?appliesTo=appointment
  let query = `
    SELECT key, label, description, icon, accepted_formats, max_size_mb,
           required, applies_to, sort_order, number_label
    FROM document_types_config
    WHERE active = true
  `;
  const params = [];
  if (appliesTo) {
    params.push(appliesTo);
    query += ` AND applies_to @> ARRAY[$1]::text[]`;
  }
  query += ' ORDER BY sort_order ASC';

  const result = await pool.query(query, params);
  res.json({ types: result.rows });
}

async function getTranslations(req, res) {
  const { lang } = req.query;
  if (!lang) return res.status(400).json({ error: 'lang query param zaroori hai' });

  const result = await pool.query(
    `SELECT document_key, label, description, number_label
     FROM document_types_translations
     WHERE language_code = $1`,
    [lang]
  );
  res.json({ translations: result.rows });
}

async function getUploadedDocuments(req, res) {
  const { referenceNumber } = req.params;
  const result = await pool.query(
    `SELECT document_key, file_path, file_name, file_size_bytes,
            document_number, uploaded_by, uploaded_at
     FROM applicant_documents
     WHERE reference_number = $1`,
    [referenceNumber]
  );

  const map = {};
  result.rows.forEach((row) => { map[row.document_key] = row; });
  res.json({ uploaded: map });
}

// Uploads one document. Validates that the reference number belongs
// to a real application/appointment before accepting the file — a
// previous version allowed uploads against ANY reference string,
// which produced orphan rows tied to neither table.
async function uploadDocument(req, res) {
  const { referenceNumber, passportNumber, documentKey, uploadedBy, documentNumber } = req.body;
  const file = req.file;

  if (!referenceNumber || !documentKey || !file) {
    return res.status(400).json({ error: 'referenceNumber, documentKey aur file zaroori hain' });
  }

  const refCheck = await pool.query(
    `SELECT 1 FROM visa_applications WHERE reference_number = $1
     UNION
     SELECT 1 FROM appointments WHERE reference_number = $1`,
    [referenceNumber]
  );
  if (refCheck.rows.length === 0) {
    return res.status(400).json({ error: 'Invalid reference number — no matching application or appointment found.' });
  }

  if (!isAllowedDocumentFile(file)) {
    return res.status(400).json({ error: 'Only PDF, JPG, and PNG files are allowed.' });
  }

  const ext = getExtension(file.originalname) || 'bin';
  const path = `${referenceNumber}/${documentKey}.${ext}`;

  const { error: uploadError } = await supabaseAdmin
    .storage
    .from(DOC_BUCKET)
    .upload(path, file.buffer, { upsert: true, contentType: file.mimetype });
  if (uploadError) throw uploadError;

  await pool.query(
    `INSERT INTO applicant_documents (
       reference_number, passport_number, document_key, file_path,
       file_name, file_size_bytes, uploaded_by, document_number
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (reference_number, document_key)
     DO UPDATE SET file_path = $4, file_name = $5, file_size_bytes = $6,
                    uploaded_by = $7, document_number = $8, uploaded_at = now()`,
    [
      referenceNumber,
      (passportNumber || '').toUpperCase(),
      documentKey,
      path,
      file.originalname,
      file.size,
      uploadedBy || 'user',
      documentNumber ? documentNumber.trim() : null,
    ]
  );

  res.status(201).json({ message: 'Uploaded!', path });
}

async function getSignedUrl(req, res) {
  const { path, expiry } = req.query;
  if (!path) return res.status(400).json({ error: 'path zaroori hai' });

  const { data, error } = await supabaseAdmin
    .storage
    .from(DOC_BUCKET)
    .createSignedUrl(path, parseInt(expiry, 10) || 300);
  if (error) throw error;

  res.json({ signedUrl: data.signedUrl });
}

module.exports = { getDocumentTypes, getTranslations, getUploadedDocuments, uploadDocument, getSignedUrl };
