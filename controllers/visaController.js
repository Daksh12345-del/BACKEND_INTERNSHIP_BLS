const bcrypt = require('bcrypt');
const pool = require('../db');
const { isValidEmail, isValidPassword, isValidDateString } = require('../utils/validators');

const REQUIRED_FIELDS = [
  'stay_type', 'first_name', 'last_name', 'date_of_birth', 'gender', 'nationality',
  'email', 'mobile', 'passport_number', 'passport_issue', 'passport_expiry',
  'place_of_issue', 'issuing_authority', 'visa_type', 'destination_country',
  'appointment_state', 'appointment_city', 'departure_date', 'return_date',
  'duration_days', 'purpose_of_visit', 'password',
];
const LONG_STAY_FIELDS = ['employer_name', 'sponsor_name', 'address_in_spain', 'long_stay_purpose'];
const DATE_FIELDS = ['date_of_birth', 'passport_issue', 'passport_expiry', 'departure_date', 'return_date'];

function validateApplication(record) {
  const missing = REQUIRED_FIELDS.filter((f) => record[f] === undefined || record[f] === null || record[f] === '');
  if (missing.length > 0) return `Zaroori fields missing hain: ${missing.join(', ')}`;

  if (record.stay_type === 'long') {
    const missingLong = LONG_STAY_FIELDS.filter((f) => !record[f]);
    if (missingLong.length > 0) return `Long stay ke liye ye fields zaroori hain: ${missingLong.join(', ')}`;
  }

  if (!isValidEmail(record.email)) return 'Please enter a valid email address.';
  if (!isValidPassword(record.password)) return 'Password kam se kam 6 characters ka hona chahiye.';

  const badDate = DATE_FIELDS.find((f) => !isValidDateString(record[f]));
  if (badDate) return `${badDate} sahi format (YYYY-MM-DD) mein honi chahiye.`;

  return null;
}

// Submits a visa application AND creates/updates the applicant's
// account in the same transaction — this is intentionally the one
// unauthenticated write route, since it's how an account first comes
// to exist (no token can be issued before this point).
async function applyForVisa(req, res) {
  const record = req.body;
  const validationError = validateApplication(record);
  if (validationError) return res.status(400).json({ error: validationError });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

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
      record.employer_name, record.sponsor_name, record.address_in_spain, record.long_stay_purpose,
    ];

    const result = await client.query(insertQuery, values);
    const referenceNumber = result.rows[0].reference_number;

    // Register in the shared registry table so applicant_documents' FK
    // constraint can find this reference regardless of source table.
    await client.query(
      `INSERT INTO applications_registry (reference_number, source_table) VALUES ($1, 'visa_applications')`,
      [referenceNumber]
    );

    const hashedPassword = await bcrypt.hash(record.password, 10);
    await client.query(
      `INSERT INTO user_accounts (email, password) VALUES ($1, $2)
       ON CONFLICT (email) DO UPDATE SET password = $2`,
      [record.email.toLowerCase(), hashedPassword]
    );

    await client.query('COMMIT');
    res.status(201).json({ message: 'Application submitted!', reference_number: referenceNumber });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err; // asyncHandler logs it and sends the 500 response
  } finally {
    client.release();
  }
}

// Requires login; also checks the token's email matches the URL's
// email so a logged-in applicant can only ever pull up their OWN
// application (IDOR fix — not just "authenticated", "authorized").
async function getMyApplication(req, res) {
  const { email } = req.params;
  if (email.toLowerCase() !== req.user.email.toLowerCase()) {
    return res.status(403).json({ error: 'Not authorized to view this data.' });
  }

  const result = await pool.query(
    `SELECT * FROM visa_applications WHERE email = $1 ORDER BY created_at DESC LIMIT 1`,
    [email.toLowerCase()]
  );

  res.status(200).json({ application: result.rows[0] || null });
}

// Public lookup by appointment number + passport — two-factor enough
// that knowing just one isn't sufficient to pull someone's record.
async function trackApplication(req, res) {
  const { appointmentNumber, passport } = req.params;

  const result = await pool.query(
    `SELECT reference_number, full_name, purpose_of_visit, appointment_centre,
            destination_country, created_at, passport_number,
            tracking_stage, courier_opted
     FROM appointments
     WHERE reference_number = $1 AND passport_number = $2
     LIMIT 1`,
    [appointmentNumber.toUpperCase(), passport.toUpperCase()]
  );

  res.status(200).json({ application: result.rows[0] || null });
}

// Same identity check as trackApplication, used by the Documents
// Checklist page to confirm the appointment exists before showing
// upload UI. The checklist/upload data itself lives elsewhere.
async function verifyForDocuments(req, res) {
  const { appointmentNumber, passport } = req.params;

  const result = await pool.query(
    `SELECT reference_number, full_name, passport_number
     FROM appointments
     WHERE reference_number = $1 AND passport_number = $2
     LIMIT 1`,
    [appointmentNumber.toUpperCase(), passport.toUpperCase()]
  );

  res.status(200).json({ application: result.rows[0] || null });
}

module.exports = { applyForVisa, getMyApplication, trackApplication, verifyForDocuments };
