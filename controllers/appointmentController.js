const pool = require('../db');
const { isValidEmail, isValidDateString } = require('../utils/validators');
const { generateRefNumber } = require('../utils/refNumber');
const { consumeVerificationToken } = require('./verificationController');

async function getSettings(req, res) {
  const result = await pool.query('SELECT setting_key, setting_value FROM appointment_settings');
  res.json({ settings: result.rows });
}

async function getCounters(req, res) {
  const result = await pool.query('SELECT id, name FROM counters WHERE active = true ORDER BY sort_order ASC');
  res.json({ counters: result.rows });
}

async function getTimeSlots(req, res) {
  const result = await pool.query('SELECT id, label FROM time_slots WHERE active = true ORDER BY sort_order ASC');
  res.json({ slots: result.rows });
}

async function getLocations(req, res) {
  const [countries, states, cities] = await Promise.all([
    pool.query('SELECT id, name FROM countries WHERE active = true ORDER BY sort_order ASC'),
    pool.query('SELECT id, country_id, name FROM states WHERE active = true ORDER BY sort_order ASC'),
    pool.query('SELECT id, state_id, country_id, name FROM cities WHERE active = true ORDER BY sort_order ASC'),
  ]);
  res.json({ countries: countries.rows, states: states.rows, cities: cities.rows });
}

async function getBlockedDates(req, res) {
  const result = await pool.query('SELECT blocked_date, reason FROM blocked_dates');
  res.json({ blockedDates: result.rows });
}

async function getBookedData(req, res) {
  const result = await pool.query(
    `SELECT appointment_date, slot_index, counter FROM appointments WHERE status = 'confirmed'`
  );
  res.json({ booked: result.rows });
}

async function getServiceCatalogue(req, res) {
  const result = await pool.query(
    'SELECT id, name, price FROM service_catalogue WHERE active = true ORDER BY sort_order ASC'
  );
  res.json({ services: result.rows });
}

// Requires login + ownership check (IDOR fix).
async function getRegistrationAutofill(req, res) {
  const { email } = req.params;
  if (email.toLowerCase() !== req.user.email.toLowerCase()) {
    return res.status(403).json({ error: 'Not authorized to view this data.' });
  }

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

  if (result.rows.length === 0) return res.json({ registered: false, application: null });
  res.json({ registered: true, application: result.rows[0] });
}

const BOOKING_SELECT_COLS = `
  reference_number, full_name, email, mobile, passport_number,
  purpose_of_visit, destination_country, appointment_centre,
  appointment_country, appointment_date, slot_time, counter,
  notes, requested_services, status, created_at
`;

// Requires login + ownership check (IDOR fix).
// NOTE: kept for backward compatibility (returns just the most recent
// confirmed appointment) — but is NO LONGER used to block new bookings.
// One email can now hold multiple appointments; use getMyAppointments
// for the full list.
async function checkAlreadyBooked(req, res) {
  const { email } = req.params;
  if (email.toLowerCase() !== req.user.email.toLowerCase()) {
    return res.status(403).json({ error: 'Not authorized to view this data.' });
  }

  const byEmail = await pool.query(
    `SELECT ${BOOKING_SELECT_COLS} FROM appointments WHERE email = $1 AND status = 'confirmed' ORDER BY appointment_date DESC LIMIT 1`,
    [email.toLowerCase()]
  );
  if (byEmail.rows.length > 0) {
    return res.json({ alreadyBooked: true, appointment: byEmail.rows[0] });
  }

  res.json({ alreadyBooked: false, appointment: null });
}

// Requires login + ownership check (IDOR fix). Returns EVERY confirmed
// appointment for this email, newest first — powers the "Manage
// Appointment" page so one email can track/cancel multiple bookings.
async function getMyAppointments(req, res) {
  const { email } = req.params;
  if (email.toLowerCase() !== req.user.email.toLowerCase()) {
    return res.status(403).json({ error: 'Not authorized to view this data.' });
  }

  const result = await pool.query(
    `SELECT ${BOOKING_SELECT_COLS} FROM appointments WHERE email = $1 AND status != 'cancelled' ORDER BY appointment_date DESC, created_at DESC`,
    [email.toLowerCase()]
  );

  res.json({ appointments: result.rows });
}

// Requires login + ownership check (IDOR fix). Soft-cancels a booking
// (status -> 'cancelled') so its slot immediately frees up again —
// getBookedData only counts status = 'confirmed' rows.
async function cancelAppointment(req, res) {
  const { referenceNumber } = req.params;

  const existing = await pool.query(
    `SELECT email, status FROM appointments WHERE reference_number = $1 LIMIT 1`,
    [referenceNumber]
  );
  if (existing.rows.length === 0) {
    return res.status(404).json({ error: 'Appointment not found.' });
  }
  if (existing.rows[0].email.toLowerCase() !== req.user.email.toLowerCase()) {
    return res.status(403).json({ error: 'Not authorized to cancel this appointment.' });
  }
  if (existing.rows[0].status === 'cancelled') {
    return res.status(409).json({ error: 'This appointment is already cancelled.' });
  }

  await pool.query(
    `UPDATE appointments SET status = 'cancelled' WHERE reference_number = $1`,
    [referenceNumber]
  );

  res.json({ message: 'Appointment cancelled.' });
}

function validateBookingInput(body) {
  const {
    full_name, email, mobile, passport_number, passport_issue, passport_expiry,
    purpose_of_visit, appointment_centre, appointment_date, slot_index, counter,
  } = body;

  if (!full_name || !email || !mobile || !passport_number || !purpose_of_visit ||
      !appointment_centre || !appointment_date || slot_index === undefined || !counter) {
    return 'Zaroori fields missing hain';
  }
  if (!body.verification_token) {
    return 'Identity verification is required before booking.';
  }
  if (!isValidEmail(email)) return 'Please enter a valid email address.';
  if (!isValidDateString(appointment_date)) return 'Appointment date sahi format (YYYY-MM-DD) mein honi chahiye.';
  if (!isValidDateString(passport_expiry)) return 'Passport expiry date sahi format (YYYY-MM-DD) mein honi chahiye.';
  if (passport_issue && !isValidDateString(passport_issue)) {
    return 'Passport issue date sahi format (YYYY-MM-DD) mein honi chahiye.';
  }
  return null;
}

// Books an appointment inside a transaction: locks the target slot row
// set (FOR UPDATE) to prevent two concurrent requests double-booking the
// same slot, then inserts. One email/mobile can hold multiple confirmed
// appointments now — only the slot itself has to be free. All checks
// happen server-side — the frontend's own "is this slot free" display
// is just UI, never trusted here.
async function bookAppointment(req, res) {
  const validationError = validateBookingInput(req.body);
  if (validationError) return res.status(400).json({ error: validationError });

  const {
    full_name, email, mobile, passport_number, passport_issue, passport_expiry,
    purpose_of_visit, destination_country, appointment_country, appointment_centre,
    appointment_date, slot_index, slot_time, counter, notes, requested_services,
    verification_token,
  } = req.body;

  // Identity verification (AI-generated questions, answered on the
  // appointment page) MUST have already passed for this exact email —
  // the token is one-time-use and is consumed here. Never trust a
  // frontend "verified: true" flag; this is the only source of truth.
  if (!consumeVerificationToken(verification_token, email)) {
    return res.status(401).json({
      error: 'Identity verification failed or expired. Please verify your details again before booking.',
    });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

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
      passport_issue || null, passport_expiry, purpose_of_visit, appointment_centre,
      appointment_country || null, destination_country, appointment_date, slot_index,
      slot_time, counter, notes || null, JSON.stringify(requested_services || []),
    ];
    const result = await client.query(insertQuery, values);

    await client.query(
      `INSERT INTO applications_registry (reference_number, source_table) VALUES ($1, 'appointments')`,
      [referenceNumber]
    );

    await client.query('COMMIT');
    res.status(201).json({ message: 'Appointment booked!', reference_number: result.rows[0].reference_number });
  } catch (err) {
    await client.query('ROLLBACK');

    // Postgres unique-violation (e.g. a leftover UNIQUE constraint on
    // email/mobile from the old one-appointment-per-email design that
    // was never dropped from the live table) — surface this clearly
    // instead of letting it fall through to the generic 500 handler,
    // which just says "Something went wrong" and gives no clue why.
    if (err.code === '23505') {
      console.error('[bookAppointment] unique constraint violation:', err.constraint, err.detail);
      return res.status(409).json({
        error: `Booking blocked by a database constraint (${err.constraint || 'unique_violation'}). ` +
               `This usually means a leftover UNIQUE constraint on the appointments table is still ` +
               `enforcing "one appointment per email/mobile" even though multiple appointments are ` +
               `now allowed — check pg_constraint for the appointments table and drop it if so.`,
      });
    }

    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  getSettings, getCounters, getTimeSlots, getLocations, getBlockedDates,
  getBookedData, getServiceCatalogue, getRegistrationAutofill,
  checkAlreadyBooked, getMyAppointments, cancelAppointment, bookAppointment,
};