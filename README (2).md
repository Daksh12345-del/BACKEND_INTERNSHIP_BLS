# BLS International Visa Portal (Clone) — Internship Project

A full-stack clone of the BLS International visa-appointment platform, built to practice
end-to-end product development: applicant-facing visa application flow, appointment
booking, document upload with OCR/face verification, application tracking, an admin
panel, and an automated test suite.

> **Assumption:** this README assumes the three project pieces (frontend, backend,
> admin panel) live as sibling folders in one repository, as laid out below. Adjust
> paths if your actual folder structure differs.

---

## 1. Project structure

```
.
├── backend/                  # Express API + Postgres (via Supabase)
│   ├── routes/
│   │   ├── userRoutes.js     # signup, login, visa application, appointments, documents
│   │   └── adminRoutes.js    # admin login + generic table/storage proxy
│   ├── middleware/
│   │   ├── authMiddleware.js       # admin JWT verification
│   │   ├── userAuthMiddleware.js   # applicant JWT verification
│   │   └── rateLimiter.js          # login + general rate limits
│   ├── utils/validators.js   # email / password / date-string validation
│   ├── db.js                 # Postgres connection pool
│   ├── server.js             # app entrypoint — CORS, helmet, routes, error handler
│   ├── rehash-admins.js      # one-time script: hash any plaintext admin passwords
│   ├── supabase_setup.sql    # base schema
│   └── locked_fields_setup.sql   # trigger: locks immutable fields post-insert
│
├── admin/                    # Admin panel (static HTML/CSS/JS, no framework)
│   ├── admin.html
│   ├── admin.css
│   └── admin.js              # talks to backend via /api/admin/db/:table proxy
│
├── frontend/                 # Applicant-facing pages (static HTML/CSS/JS per page)
│   ├── login/
│   ├── Visa application/     # includes passport-ocr.js, face-verify.js
│   ├── appointment/
│   ├── dashboard/
│   ├── track/
│   └── tests/                # Selenium + pytest end-to-end suite
│
└── .github/workflows/        # CI: Selenium E2E + backend smoke test
```

---

## 2. Tech stack

| Layer | Technology |
|---|---|
| Frontend | Vanilla HTML/CSS/JS, one folder per page (no build step) |
| Backend | Node.js, Express 5 |
| Database | PostgreSQL, hosted via Supabase |
| File storage | Supabase Storage (applicant document uploads) |
| Auth | JWT (separate secrets for applicant vs. admin tokens), bcrypt password hashing |
| Testing | Selenium + pytest (E2E), GitHub Actions (CI) |

---

## 3. Setup

### 3.1 Prerequisites
- Node.js 20+
- A Supabase project (Postgres database + Storage bucket)
- Python 3.11+ (only needed to run the Selenium test suite)

### 3.2 Backend

```bash
cd backend
npm install
cp .env.example .env      # then fill in real values — see table below
```

**Environment variables** (`backend/.env`):

| Variable | Purpose |
|---|---|
| `DB_USER`, `DB_PASSWORD`, `DB_HOST`, `DB_PORT`, `DB_NAME` | Postgres connection (Supabase connection pooler) |
| `SUPABASE_URL` | Your Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Service role key — **backend only, never sent to the browser** |
| `JWT_SECRET` | Signs applicant login tokens |
| `ADMIN_JWT_SECRET` | Signs admin login tokens — must differ from `JWT_SECRET` |
| `PORT` | API port (default 5000) |
| `ALLOWED_ORIGINS` | Comma-separated list of frontend origins allowed by CORS |

Generate strong secrets with:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Run the database setup scripts once, in order, against your Supabase Postgres instance:
```bash
psql "$DATABASE_URL" -f supabase_setup.sql
psql "$DATABASE_URL" -f locked_fields_setup.sql
```

Start the server:
```bash
npm start        # or: node server.js
```
Confirm it's up: `curl http://localhost:5000/api/test` should return a DB timestamp.

### 3.3 Frontend & admin panel

These are static pages — no build step. Serve them with any static server, e.g.:
```bash
npx serve frontend -l 5500
npx serve admin -l 5600
```
Make sure the ports you use are listed in the backend's `ALLOWED_ORIGINS`.

### 3.4 Running tests

```bash
cd frontend/tests
pip install -r requirements.txt
pytest
```
Requires the backend and frontend both running locally first (see `test/session_data.json` / `utils/login_helper.py` for how test sessions are bootstrapped).

---

## 4. Auth flow, briefly

Two independent JWT tracks — applicants and admins never share a token or a secret:

- **Applicants:** `POST /api/users/signup` or `/login` → bcrypt-verified → JWT signed with
  `JWT_SECRET`, 7-day expiry. Sent as `Authorization: Bearer <token>` on protected routes
  (e.g. `GET /api/users/visa/application/:email`), which also check that the token's
  email matches the `:email` in the URL — so one applicant can never pull up another's
  data by guessing an email.
- **Admins:** `POST /api/admin/login` → bcrypt-verified → JWT signed with
  `ADMIN_JWT_SECRET`, 8-hour expiry. Every other `/api/admin/*` route requires this
  token (`middleware/authMiddleware.js`), including the generic `/api/admin/db/:table`
  proxy the admin panel uses instead of talking to Supabase directly from the browser.
- Visa application submission (`/visa/apply`) and appointment booking
  (`/appointment/book`) are intentionally unauthenticated — they're how an account
  gets created in the first place, so no token can exist yet at that point.

---

## 5. API reference (backend)

### Public / applicant (`/api/users`)
| Method & path | Purpose |
|---|---|
| `POST /signup` | Create account |
| `POST /login` | Password login → JWT |
| `POST /otp-login` | Exchange a verified Supabase OTP session for our JWT |
| `POST /visa/apply` | Submit visa application + create/update account |
| `GET /visa/application/:email` 🔒 | Latest application for the logged-in applicant |
| `GET /visa/track/:appointmentNumber/:passport` | Public tracking lookup |
| `GET /visa/documents/:appointmentNumber/:passport` | Verify applicant for document checklist |
| `GET /appointment/*` | Settings, counters, time slots, locations, blocked dates, booked slots, service catalogue |
| `GET /appointment/registration/:email` 🔒 | Autofill data for booking |
| `GET /appointment/check-booked/:email` 🔒 | Check for an existing confirmed booking |
| `POST /appointment/book` | Book an appointment (transactional, race-safe slot locking) |
| `GET /documents/types`, `/documents/translations` | Document checklist config |
| `GET /documents/uploaded/:referenceNumber` | Uploaded documents for a reference |
| `POST /documents/upload` | Upload a document (5MB cap, validated against a real application/appointment) |
| `GET /documents/signed-url` | Time-limited signed URL to view/download a file |

🔒 = requires applicant JWT + ownership check

### Admin (`/api/admin`)
| Method & path | Purpose |
|---|---|
| `POST /login` | Admin login → JWT |
| `GET/POST/PATCH/DELETE /db/:table` 🔒 | Generic, allowlisted table CRUD (PostgREST-style filters via query string) |
| `POST /storage/:bucket/upload` 🔒 | Upload to an allowlisted storage bucket |
| `POST /storage/:bucket/signed-url` 🔒 | Signed URL for a stored file |

🔒 = requires admin JWT

---

## 6. Known limitations / roadmap

- Routes are handler-per-file rather than split into controller/service layers —
  fine at current size, worth revisiting if the route files keep growing.
- The generic `/api/admin/db/:table` proxy is convenient but broad; table-specific
  routes would allow finer-grained permissions per admin role in future.
- No automated backend unit tests yet (current coverage is Selenium E2E only).

---

## 7. Security notes

- Never commit `.env` — see `.env.example` for the variable names without values.
- Applicant and admin JWT secrets must be different, sufficiently random (32+ bytes),
  and rotated if ever exposed.
- The Supabase **service role key** only ever lives on the backend — the frontend and
  admin panel talk to Supabase exclusively through this API, never with direct keys.
