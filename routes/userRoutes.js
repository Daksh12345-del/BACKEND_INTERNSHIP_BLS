const express = require('express');
const router = express.Router();
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const { createClient } = require('@supabase/supabase-js');
const pool = require('../db');

// Storage bucket uploads (document checklist) need the Supabase JS client —
// runs on the BACKEND with the SERVICE ROLE key (never exposed to frontend).
// Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to your .env file.
const supabaseAdmin = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);
const DOC_BUCKET = 'applicant-documents';
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB hard cap
});

// Generate a booking reference number server-side (never trust one from the frontend)
function generateRefNumber() {
  return 'BLS-' + Date.now().toString(36).toUpperCase().slice(-5) +
    '-' + Math.random().toString(36).slice(2, 5).toUpperCase();
}

// ===== SIGNUP ROUTE =====
router.post('/signup', async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'Email aur password dono zaroori hain' });
  }

  try {
    // Check karo user pehle se toh nahi hai
    const existingUser = await pool.query(
      'SELECT * FROM user_accounts WHERE email = $1',
      [email.toLowerCase()]
    );

    if (existingUser.rows.length > 0) {
      return res.status(400).json({ error: 'Ye email pehle se registered hai' });
    }

    // Password ko encrypt karo
    const hashedPassword = await bcrypt.hash(password, 10);

    // Naya user database mein daalo
    const newUser = await pool.query(
      'INSERT INTO user_accounts (email, password) VALUES ($1, $2) RETURNING id, email, created_at',
      [email.toLowerCase(), hashedPassword]
    );

    res.status(201).json({ message: 'Signup successful!', user: newUser.rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ===== LOGIN ROUTE =====
router.post('/login', async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'Email aur password dono zaroori hain' });
  }

  try {
    // User dhoondo email se
    const result = await pool.query(
      'SELECT * FROM user_accounts WHERE email = $1',
      [email.toLowerCase()]
    );

    if (result.rows.length === 0) {
      return res.status(400).json({ error: 'User nahi mila' });
    }

    const user = result.rows[0];

    // Password check karo
    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(400).json({ error: 'Galat password' });
    }

    // Token banao
    const token = jwt.sign(
      { id: user.id, email: user.email },
      process.env.JWT_SECRET || 'temporary_secret_key',
      { expiresIn: '7d' }
    );

    res.json({ message: 'Login successful!', token, user: { id: user.id, email: user.email } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ===== VISA APPLICATION SUBMIT (+ account creation) =====
router.post('/visa/apply', async (req, res) => {
  const record = req.body;
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // 1. Insert visa application
    const insertQuery = `
      INSERT INTO visa_applications (
        stay_type, first_name, last_name, date_of_birth, gender, nationality,
        email, mobile, passport_number, passport_issue, passport_expiry,
        place_of_issue, issuing_authority, visa_type, destination_country,
        appointment_state, appointment_city, departure_date, return_date,
        duration_days, purpose_of_visit, status,
        employer_name, sponsor_name, address_in_spain, long_stay_purpose
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26
      ) RETURNING reference_number, id
    `;
    const values = [
      record.stay_type, record.first_name, record.last_name, record.date_of_birth,
      record.gender, record.nationality, record.email, record.mobile,
      record.passport_number, record.passport_issue, record.passport_expiry,
      record.place_of_issue, record.issuing_authority, record.visa_type,
      record.destination_country, record.appointment_state, record.appointment_city,
      record.departure_date, record.return_date, record.duration_days,
      record.purpose_of_visit, 'submitted',
      record.employer_name, record.sponsor_name, record.address_in_spain, record.long_stay_purpose
    ];

    const result = await client.query(insertQuery, values);
    const referenceNumber = result.rows[0].reference_number;

    // 2. Create/update user account (password encrypted this time!)
    const hashedPassword = await bcrypt.hash(record.password, 10);
    await client.query(
      `INSERT INTO user_accounts (email, password)
       VALUES ($1, $2)
       ON CONFLICT (email) DO UPDATE SET password = $2`,
      [record.email.toLowerCase(), hashedPassword]
    );

    await client.query('COMMIT');
    res.status(201).json({ message: 'Application submitted!', reference_number: referenceNumber });

  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

// ===== GET LATEST APPLICATION FOR AN EMAIL =====
router.get('/visa/application/:email', async (req, res) => {
  const { email } = req.params;

  try {
    const result = await pool.query(
      `SELECT * FROM visa_applications
       WHERE email = $1
       ORDER BY created_at DESC
       LIMIT 1`,
      [email.toLowerCase()]
    );

    if (result.rows.length === 0) {
      return res.status(200).json({ application: null }); // no app yet — error nahi hai
    }

    res.status(200).json({ application: result.rows[0] });

  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ===== TRACK APPLICATION (public lookup by appointment number + passport) =====
// Sirf `appointments` table use hoti hai — visa_applications ka koi reference
// number yahan involve nahi hota. tracking_stage/courier_opted bhi ab isi
// table ke columns hain (Admin panel se update honge).
router.get('/visa/track/:appointmentNumber/:passport', async (req, res) => {
  const { appointmentNumber, passport } = req.params;

  try {
    const result = await pool.query(
      `SELECT reference_number, full_name, purpose_of_visit, appointment_centre,
              destination_country, created_at, passport_number,
              tracking_stage, courier_opted
       FROM appointments
       WHERE reference_number = $1 AND passport_number = $2
       LIMIT 1`,
      [appointmentNumber.toUpperCase(), passport.toUpperCase()]
    );

    if (result.rows.length === 0) {
      return res.status(200).json({ application: null }); // not found — error nahi hai
    }

    res.status(200).json({ application: result.rows[0] });

  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ===== DOCUMENT CHECKLIST — verify applicant (appointment number + passport) =====
// Same identity check as /visa/track, but used by the Documents Checklist page.
// Only confirms the appointment exists; the actual checklist/upload data is
// handled separately (document_types_config / applicant_documents).
router.get('/visa/documents/:appointmentNumber/:passport', async (req, res) => {
  const { appointmentNumber, passport } = req.params;

  try {
    const result = await pool.query(
      `SELECT reference_number, full_name, passport_number
       FROM appointments
       WHERE reference_number = $1 AND passport_number = $2
       LIMIT 1`,
      [appointmentNumber.toUpperCase(), passport.toUpperCase()]
    );

    if (result.rows.length === 0) {
      return res.status(200).json({ application: null }); // not found — error nahi hai
    }

    res.status(200).json({ application: result.rows[0] });

  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ═══════════════════════════════════════════════════════════
//  APPOINTMENT PAGE ROUTES
//  Used by appointment.js — settings, counters, slots, locations,
//  blocked dates, booked data, registration/autofill, booking.
// ═══════════════════════════════════════════════════════════

// ===== SETTINGS (lunch break config) =====
router.get('/appointment/settings', async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT setting_key, setting_value FROM appointment_settings'
    );
    res.json({ settings: result.rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ===== COUNTERS (active only) =====
router.get('/appointment/counters', async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, name FROM counters WHERE active = true ORDER BY sort_order ASC'
    );
    res.json({ counters: result.rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ===== TIME SLOTS (active only) =====
router.get('/appointment/time-slots', async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, label FROM time_slots WHERE active = true ORDER BY sort_order ASC'
    );
    res.json({ slots: result.rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ===== LOCATIONS — countries + states + cities in one shot =====
router.get('/appointment/locations', async (req, res) => {
  try {
    const [countries, states, cities] = await Promise.all([
      pool.query('SELECT id, name FROM countries WHERE active = true ORDER BY sort_order ASC'),
      pool.query('SELECT id, country_id, name FROM states WHERE active = true ORDER BY sort_order ASC'),
      pool.query('SELECT id, state_id, country_id, name FROM cities WHERE active = true ORDER BY sort_order ASC'),
    ]);
    res.json({
      countries: countries.rows,
      states: states.rows,
      cities: cities.rows,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ===== BLOCKED DATES =====
router.get('/appointment/blocked-dates', async (req, res) => {
  try {
    const result = await pool.query('SELECT blocked_date, reason FROM blocked_dates');
    res.json({ blockedDates: result.rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ===== BOOKED DATA — which slots/counters are taken (for calendar) =====
router.get('/appointment/booked-data', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT appointment_date, slot_index, counter
       FROM appointments
       WHERE status = 'confirmed'`
    );
    res.json({ booked: result.rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ===== SERVICE CATALOGUE (VAS pricing) =====
router.get('/appointment/service-catalogue', async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, name, price FROM service_catalogue WHERE active = true ORDER BY sort_order ASC'
    );
    res.json({ services: result.rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ===== REGISTRATION CHECK + AUTOFILL DATA =====
router.get('/appointment/registration/:email', async (req, res) => {
  const { email } = req.params;
  try {
    const result = await pool.query(
      `SELECT id, reference_number, first_name, last_name, email, mobile,
              passport_number, passport_issue, passport_expiry,
              purpose_of_visit, destination_country, appointment_state, appointment_city
       FROM visa_applications
       WHERE email = $1
       ORDER BY created_at DESC
       LIMIT 1`,
      [email.toLowerCase()]
    );

    if (result.rows.length === 0) {
      return res.json({ registered: false, application: null });
    }

    res.json({ registered: true, application: result.rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ===== CHECK ALREADY BOOKED (by email OR mobile) =====
router.get('/appointment/check-booked/:email', async (req, res) => {
  const { email } = req.params;
  try {
    const byEmail = await pool.query(
      `SELECT reference_number, appointment_date, slot_time, counter, mobile
       FROM appointments
       WHERE email = $1 AND status = 'confirmed'
       LIMIT 1`,
      [email.toLowerCase()]
    );

    if (byEmail.rows.length > 0) {
      return res.json({ alreadyBooked: true, appointment: byEmail.rows[0] });
    }

    // Also check by mobile (fetched from visa_applications)
    const appData = await pool.query(
      'SELECT mobile FROM visa_applications WHERE email = $1 ORDER BY created_at DESC LIMIT 1',
      [email.toLowerCase()]
    );

    if (appData.rows.length > 0 && appData.rows[0].mobile) {
      const byMobile = await pool.query(
        `SELECT reference_number, appointment_date, slot_time, counter
         FROM appointments
         WHERE mobile = $1 AND status = 'confirmed'
         LIMIT 1`,
        [appData.rows[0].mobile]
      );
      if (byMobile.rows.length > 0) {
        return res.json({ alreadyBooked: true, appointment: byMobile.rows[0] });
      }
    }

    res.json({ alreadyBooked: false, appointment: null });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ===== BOOK APPOINTMENT (secure — all checks happen server-side) =====
router.post('/appointment/book', async (req, res) => {
  const {
    full_name, email, mobile, passport_number, passport_issue, passport_expiry,
    purpose_of_visit, destination_country, appointment_country, appointment_centre,
    appointment_date, slot_index, slot_time, counter, notes, requested_services,
  } = req.body;

  if (!full_name || !email || !appointment_date || slot_index === undefined || !counter) {
    return res.status(400).json({ error: 'Zaroori fields missing hain' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // 1. Already-booked check (server-side, race-condition safe)
    const existing = await client.query(
      `SELECT reference_number FROM appointments
       WHERE email = $1 AND status = 'confirmed' LIMIT 1`,
      [email.toLowerCase()]
    );
    if (existing.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'Aapka pehle se ek confirmed appointment hai.',
        reference_number: existing.rows[0].reference_number,
      });
    }

    // 2. Slot-taken check (lock the row set to prevent double booking)
    const slotTaken = await client.query(
      `SELECT id FROM appointments
       WHERE appointment_date = $1 AND slot_index = $2 AND counter = $3 AND status = 'confirmed'
       FOR UPDATE`,
      [appointment_date, slot_index, counter]
    );
    if (slotTaken.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Ye slot abhi abhi book ho gaya hai. Dusra select karein.' });
    }

    // 3. Insert
    const referenceNumber = generateRefNumber();
    const insertQuery = `
      INSERT INTO appointments (
        reference_number, full_name, email, mobile, passport_number,
        passport_issue, passport_expiry, purpose_of_visit, appointment_centre,
        appointment_country, destination_country, appointment_date, slot_index,
        slot_time, counter, notes, status, requested_services
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,'confirmed',$17
      ) RETURNING reference_number
    `;
    const values = [
      referenceNumber, full_name, email.toLowerCase(), mobile, passport_number,
      passport_issue || null, passport_expiry || null, purpose_of_visit, appointment_centre,
      appointment_country || null, destination_country, appointment_date, slot_index,
      slot_time, counter, notes || null, JSON.stringify(requested_services || []),
    ];
    const result = await client.query(insertQuery, values);

    await client.query('COMMIT');
    res.status(201).json({ message: 'Appointment booked!', reference_number: result.rows[0].reference_number });
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

// ═══════════════════════════════════════════════════════════
//  DOCUMENT CHECKLIST ROUTES
//  Used by docshared.js — document types, uploaded status, file
//  upload (Supabase Storage via service role key), signed URLs.
// ═══════════════════════════════════════════════════════════

// ===== DOCUMENT TYPES CONFIG (optionally filtered by applies_to) =====
router.get('/documents/types', async (req, res) => {
  const { appliesTo } = req.query; // e.g. ?appliesTo=appointment
  try {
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
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ===== DOCUMENT TYPE TRANSLATIONS (for non-English site language) =====
router.get('/documents/translations', async (req, res) => {
  const { lang } = req.query;
  if (!lang) return res.status(400).json({ error: 'lang query param zaroori hai' });
  try {
    const result = await pool.query(
      `SELECT document_key, label, description, number_label
       FROM document_types_translations
       WHERE language_code = $1`,
      [lang]
    );
    res.json({ translations: result.rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ===== UPLOADED DOCUMENTS for a reference number =====
router.get('/documents/uploaded/:referenceNumber', async (req, res) => {
  const { referenceNumber } = req.params;
  try {
    const result = await pool.query(
      `SELECT document_key, file_path, file_name, file_size_bytes,
              document_number, uploaded_by, uploaded_at
       FROM applicant_documents
       WHERE reference_number = $1`,
      [referenceNumber]
    );
    const map = {};
    result.rows.forEach(row => { map[row.document_key] = row; });
    res.json({ uploaded: map });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ===== UPLOAD A FILE (multipart/form-data) =====
// Fields: referenceNumber, passportNumber, documentKey, uploadedBy, documentNumber
// File field name: "file"
router.post('/documents/upload', upload.single('file'), async (req, res) => {
  const { referenceNumber, passportNumber, documentKey, uploadedBy, documentNumber } = req.body;
  const file = req.file;

  if (!referenceNumber || !documentKey || !file) {
    return res.status(400).json({ error: 'referenceNumber, documentKey aur file zaroori hain' });
  }

  try {
    const ext = (file.originalname.split('.').pop() || 'bin').toLowerCase();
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
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ===== GET A SIGNED URL to view/download a stored file =====
router.get('/documents/signed-url', async (req, res) => {
  const { path, expiry } = req.query;
  if (!path) return res.status(400).json({ error: 'path zaroori hai' });
  try {
    const { data, error } = await supabaseAdmin
      .storage
      .from(DOC_BUCKET)
      .createSignedUrl(path, parseInt(expiry, 10) || 300);
    if (error) throw error;
    res.json({ signedUrl: data.signedUrl });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;