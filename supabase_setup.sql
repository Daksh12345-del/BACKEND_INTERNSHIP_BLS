-- ══════════════════════════════════════════════════════════════════
--  BLS International — Supabase Database Setup
--  Run this SQL in: Supabase Dashboard → SQL Editor → New Query
-- ══════════════════════════════════════════════════════════════════

-- 1. Create the main visa applications table
CREATE TABLE IF NOT EXISTS visa_applications (
  id                  BIGSERIAL PRIMARY KEY,
  reference_number    TEXT UNIQUE NOT NULL DEFAULT 'BLS-' || TO_CHAR(NOW(), 'YYYY') || '-' || UPPER(LEFT(MD5(RANDOM()::TEXT), 8)),
  created_at          TIMESTAMPTZ DEFAULT NOW(),
  updated_at          TIMESTAMPTZ DEFAULT NOW(),

  -- Stay type
  stay_type           TEXT NOT NULL CHECK (stay_type IN ('short', 'long')),
  status              TEXT NOT NULL DEFAULT 'submitted'
                      CHECK (status IN ('submitted','under_review','approved','rejected','cancelled')),

  -- Personal
  first_name          TEXT NOT NULL,
  last_name           TEXT NOT NULL,
  date_of_birth       DATE NOT NULL,
  gender              TEXT CHECK (gender IN ('Male', 'Female', 'Other')),
  nationality         TEXT NOT NULL,
  email               TEXT NOT NULL,
  mobile              TEXT NOT NULL,

  -- Passport
  passport_number     TEXT NOT NULL,
  passport_issue      DATE NOT NULL,
  passport_expiry     DATE NOT NULL,
  place_of_issue      TEXT NOT NULL,
  issuing_authority   TEXT,

  -- Travel
  visa_type           TEXT NOT NULL,
  departure_date      DATE NOT NULL,
  return_date         DATE NOT NULL,
  duration_days       INTEGER NOT NULL CHECK (duration_days > 0),
  appointment_city    TEXT NOT NULL,
  purpose_of_visit    TEXT,

  -- Long stay extras (NULL for short stay)
  employer_name       TEXT,
  sponsor_name        TEXT,
  address_in_spain    TEXT,
  long_stay_purpose   TEXT
);

-- 2. Auto-update the updated_at column on every row change
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_updated_at ON visa_applications;
CREATE TRIGGER trg_updated_at
  BEFORE UPDATE ON visa_applications
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- 3. Row Level Security (RLS)
--    Important: allows anonymous inserts (form submissions)
--    but requires auth to read/update (admin only)
ALTER TABLE visa_applications ENABLE ROW LEVEL SECURITY;

-- Allow anyone (anon key) to INSERT new applications
CREATE POLICY "allow_public_insert"
  ON visa_applications
  FOR INSERT
  TO anon
  WITH CHECK (true);

-- Allow authenticated users (admins) to read everything
CREATE POLICY "allow_auth_select"
  ON visa_applications
  FOR SELECT
  TO authenticated
  USING (true);

-- Allow authenticated users to update status
CREATE POLICY "allow_auth_update"
  ON visa_applications
  FOR UPDATE
  TO authenticated
  USING (true);

-- 4. Useful indexes
CREATE INDEX IF NOT EXISTS idx_visa_email       ON visa_applications(email);
CREATE INDEX IF NOT EXISTS idx_visa_passport    ON visa_applications(passport_number);
CREATE INDEX IF NOT EXISTS idx_visa_status      ON visa_applications(status);
CREATE INDEX IF NOT EXISTS idx_visa_stay_type   ON visa_applications(stay_type);
CREATE INDEX IF NOT EXISTS idx_visa_created     ON visa_applications(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_visa_ref         ON visa_applications(reference_number);

-- 5. Sample query to view all submitted applications (run in SQL editor)
-- SELECT id, reference_number, stay_type, first_name, last_name,
--        email, mobile, nationality, passport_number,
--        visa_type, departure_date, return_date, duration_days,
--        appointment_city, status, created_at
-- FROM visa_applications
-- ORDER BY created_at DESC;

-- ══════════════════════════════════════════════════════════════════
--  SETUP INSTRUCTIONS
-- ══════════════════════════════════════════════════════════════════
-- STEP 1: Go to https://supabase.com and create a free account
-- STEP 2: Create a new project (choose any region, set a DB password)
-- STEP 3: Go to SQL Editor → New Query → paste this entire file → Run
-- STEP 4: Go to Project Settings → API:
--           Copy "Project URL"      → paste into SUPABASE_URL in script.js
--           Copy "anon public" key  → paste into SUPABASE_ANON in script.js
-- STEP 5: Open index.html in browser — the yellow banner disappears
--           and all submissions go straight to your Supabase table.
--
-- TO VIEW DATA:
--   Supabase Dashboard → Table Editor → visa_applications
--   OR use the SQL Editor with the sample query above
--
-- TO EXPORT CSV:
--   Table Editor → visa_applications → Export CSV button (top right)
-- ══════════════════════════════════════════════════════════════════
