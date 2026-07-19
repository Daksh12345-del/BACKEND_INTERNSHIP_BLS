/**
 * routes/__tests__/validators.test.js
 *
 * A starting point for backend unit tests — currently the suite has zero
 * tests below the full-browser Selenium level, so a bug in validation
 * logic isn't caught until an entire E2E flow runs (slow, and only tells
 * you *that* something broke, not *what*).
 *
 * Setup (one-time):
 *   npm install --save-dev jest supertest
 *   add to package.json: "scripts": { "test": "jest" }
 *
 * Run: npm test
 */

const { isValidEmail, isValidPassword, isValidDateString } = require('../../utils/validators');

describe('isValidEmail', () => {
  test('accepts a normal email', () => {
    expect(isValidEmail('applicant@example.com')).toBe(true);
  });

  test('rejects missing @', () => {
    expect(isValidEmail('applicantexample.com')).toBe(false);
  });

  test('rejects missing domain', () => {
    expect(isValidEmail('applicant@')).toBe(false);
  });

  test('rejects a non-string input', () => {
    expect(isValidEmail(undefined)).toBe(false);
    expect(isValidEmail(12345)).toBe(false);
  });
});

describe('isValidPassword', () => {
  test('accepts 6+ characters', () => {
    expect(isValidPassword('abcdef')).toBe(true);
  });

  test('rejects fewer than 6 characters', () => {
    expect(isValidPassword('abc')).toBe(false);
  });
});

describe('isValidDateString', () => {
  test('accepts YYYY-MM-DD', () => {
    expect(isValidDateString('2026-07-16')).toBe(true);
  });

  test('rejects an invalid calendar date', () => {
    expect(isValidDateString('2026-13-45')).toBe(false);
  });

  test('rejects wrong format (e.g. DD-MM-YYYY)', () => {
    expect(isValidDateString('16-07-2026')).toBe(false);
  });
});

/**
 * ─────────────────────────────────────────────────────────────
 * Next step, once this pattern feels comfortable: route-level tests
 * with supertest, e.g. hitting POST /api/users/signup against a real
 * (or test) database and asserting on status codes:
 *
 *   const request = require('supertest');
 *   const app = require('../../server'); // would need server.js to
 *                                         // export `app` before .listen()
 *
 *   test('signup rejects a duplicate email', async () => {
 *     const res = await request(app)
 *       .post('/api/users/signup')
 *       .send({ email: 'existing@example.com', password: 'abcdef' });
 *     expect(res.status).toBe(400);
 *   });
 *
 * This requires a test database (or a mocked `pool.query`) so tests
 * don't write into production data — worth setting up once you're
 * ready to test routes, not just pure functions.
 * ─────────────────────────────────────────────────────────────
 */