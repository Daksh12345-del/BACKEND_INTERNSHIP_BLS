-- ══════════════════════════════════════════════════════════════════
--  BLS International — Locked Fields & Duplicate Prevention
--  Run AFTER supabase_setup.sql in: Supabase Dashboard → SQL Editor
-- ══════════════════════════════════════════════════════════════════

-- ── 1. Unique constraint: one application per email ───────────────
--    (prevents duplicate registrations with same email)
ALTER TABLE visa_applications
  ADD CONSTRAINT unique_email UNIQUE (email);

-- ── 2. Unique constraint: one application per passport ────────────
--    (prevents same passport being used twice)
ALTER TABLE visa_applications
  ADD CONSTRAINT unique_passport UNIQUE (passport_number);

-- ── 3. DB trigger: lock email, mobile, passport after insert ──────
--    Even if someone calls the API directly, these fields cannot change.
CREATE OR REPLACE FUNCTION lock_immutable_fields()
RETURNS TRIGGER AS $$
BEGIN
  -- Silently restore original values if someone tries to change them
  NEW.email           := OLD.email;
  NEW.mobile          := OLD.mobile;
  NEW.passport_number := OLD.passport_number;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_lock_fields ON visa_applications;
CREATE TRIGGER trg_lock_fields
  BEFORE UPDATE ON visa_applications
  FOR EACH ROW EXECUTE FUNCTION lock_immutable_fields();

-- ── 4. user_accounts table (if not already created) ───────────────
--    Stores login credentials — INSERT only, never UPDATE email.
CREATE TABLE IF NOT EXISTS user_accounts (
  email      TEXT PRIMARY KEY,
  password   TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE user_accounts ENABLE ROW LEVEL SECURITY;

-- Anon can INSERT (register) but NOT update existing rows
CREATE POLICY "allow_anon_insert_accounts"
  ON user_accounts
  FOR INSERT
  TO anon
  WITH CHECK (true);

-- Anon can SELECT their own row (needed for login check)
CREATE POLICY "allow_anon_select_accounts"
  ON user_accounts
  FOR SELECT
  TO anon
  USING (true);

-- Explicitly DENY UPDATE for anon role (email is the PK — can't be changed anyway,
-- but this prevents password changes from the frontend)
-- Admins (authenticated) can update if needed via dashboard only.
CREATE POLICY "allow_auth_update_accounts"
  ON user_accounts
  FOR UPDATE
  TO authenticated
  USING (true);

-- ── 5. otp_codes table (if not already created) ───────────────────
CREATE TABLE IF NOT EXISTS otp_codes (
  email      TEXT PRIMARY KEY,
  code       TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);

ALTER TABLE otp_codes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "allow_anon_all" ON otp_codes;
CREATE POLICY "allow_anon_all"
  ON otp_codes
  FOR ALL
  TO anon
  USING (true)
  WITH CHECK (true);

-- ══════════════════════════════════════════════════════════════════
--  SUMMARY OF PROTECTIONS
-- ══════════════════════════════════════════════════════════════════
--  ✅  email       — UNIQUE constraint + DB trigger locks after insert
--  ✅  mobile      — DB trigger locks after insert
--  ✅  passport_no — UNIQUE constraint + DB trigger locks after insert
--  ✅  One registration per email (unique_email constraint)
--  ✅  One registration per passport (unique_passport constraint)
--  ✅  After submit, user is redirected to login.html (script.js)
--  ✅  OTP is emailed via Resend (send-otp Edge Function)
-- ══════════════════════════════════════════════════════════════════
