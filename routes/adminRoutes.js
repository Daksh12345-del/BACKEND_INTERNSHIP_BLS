// ════════════════════════════════════════════════════════════
//  routes/adminRoutes.js
//  Route definitions only — see the comment at the top of
//  userRoutes.js for why this split happened. Login stays public
//  on purpose (you can't require a token to get a token); every
//  other route below requires a valid admin token.
// ════════════════════════════════════════════════════════════

const express = require('express');
const router = express.Router();

const asyncHandler = require('../utils/asyncHandler');
const verifyAdminToken = require('../middleware/authMiddleware');
const { loginLimiter } = require('../middleware/rateLimiter');
const { adminUpload } = require('../utils/uploadConfig');

const adminAuth = require('../controllers/adminAuthController');
const adminDb = require('../controllers/adminDbController');
const adminStorage = require('../controllers/adminStorageController');

// ===== AUTH (public) =====
router.post('/login', loginLimiter, asyncHandler(adminAuth.login));

// ===== Everything below requires a valid admin login token =====
router.use(verifyAdminToken);

// ===== Generic allowlisted table CRUD =====
router.get('/db/:table', adminDb.checkTable, asyncHandler(adminDb.getTable));
router.post('/db/:table', adminDb.checkTable, asyncHandler(adminDb.insertIntoTable));
router.patch('/db/:table', adminDb.checkTable, asyncHandler(adminDb.updateTable));
router.delete('/db/:table', adminDb.checkTable, asyncHandler(adminDb.deleteFromTable));

// ===== Storage (allowlisted buckets) =====
router.post('/storage/:bucket/upload', adminUpload.single('file'), asyncHandler(adminStorage.uploadToStorage));
router.post('/storage/:bucket/signed-url', express.json(), asyncHandler(adminStorage.getSignedUrl));

module.exports = router;
