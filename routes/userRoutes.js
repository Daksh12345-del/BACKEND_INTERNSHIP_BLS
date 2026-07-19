// ════════════════════════════════════════════════════════════
//  routes/userRoutes.js
//  Route definitions only — path, middleware, controller. All
//  actual logic now lives in controllers/*.js. This file used to
//  be 709 lines of routes + logic combined; splitting the two
//  makes each controller function testable on its own (call it
//  directly with a mock req/res, no router or listening server
//  needed) and makes this file readable as a one-page map of the
//  whole applicant-facing API surface.
// ════════════════════════════════════════════════════════════

const express = require('express');
const router = express.Router();

const asyncHandler = require('../utils/asyncHandler');
const { loginLimiter } = require('../middleware/rateLimiter');
const verifyUserToken = require('../middleware/userAuthMiddleware');
const { userUpload } = require('../utils/uploadConfig');

const auth = require('../controllers/authController');
const visa = require('../controllers/visaController');
const appointment = require('../controllers/appointmentController');
const documents = require('../controllers/documentController');
const verification = require('../controllers/verificationController');

// ===== AUTH =====
router.post('/signup', loginLimiter, asyncHandler(auth.signup));
router.post('/login', loginLimiter, asyncHandler(auth.login));
router.post('/otp-login', loginLimiter, asyncHandler(auth.otpLogin));

// ===== VISA APPLICATION =====
router.post('/visa/apply', asyncHandler(visa.applyForVisa));
router.get('/visa/application/:email', verifyUserToken, asyncHandler(visa.getMyApplication));
router.get('/visa/track/:appointmentNumber/:passport', asyncHandler(visa.trackApplication));
router.get('/visa/documents/:appointmentNumber/:passport', asyncHandler(visa.verifyForDocuments));

// ===== APPOINTMENT =====
router.get('/appointment/settings', asyncHandler(appointment.getSettings));
router.get('/appointment/counters', asyncHandler(appointment.getCounters));
router.get('/appointment/time-slots', asyncHandler(appointment.getTimeSlots));
router.get('/appointment/locations', asyncHandler(appointment.getLocations));
router.get('/appointment/blocked-dates', asyncHandler(appointment.getBlockedDates));
router.get('/appointment/booked-data', asyncHandler(appointment.getBookedData));
router.get('/appointment/service-catalogue', asyncHandler(appointment.getServiceCatalogue));
router.get('/appointment/registration/:email', verifyUserToken, asyncHandler(appointment.getRegistrationAutofill));
router.get('/appointment/check-booked/:email', verifyUserToken, asyncHandler(appointment.checkAlreadyBooked));
router.get('/appointment/my-appointments/:email', verifyUserToken, asyncHandler(appointment.getMyAppointments));
router.post('/appointment/cancel/:referenceNumber', verifyUserToken, asyncHandler(appointment.cancelAppointment));
router.post('/appointment/book', asyncHandler(appointment.bookAppointment));

// ===== APPOINTMENT: AI IDENTITY VERIFICATION (pre-booking) =====
router.post('/appointment/verification/start', asyncHandler(verification.startVerification));
router.post('/appointment/verification/answer', asyncHandler(verification.answerQuestion));

// ===== DOCUMENT CHECKLIST =====
router.get('/documents/types', asyncHandler(documents.getDocumentTypes));
router.get('/documents/translations', asyncHandler(documents.getTranslations));
router.get('/documents/uploaded/:referenceNumber', asyncHandler(documents.getUploadedDocuments));
router.post('/documents/upload', userUpload.single('file'), asyncHandler(documents.uploadDocument));
router.get('/documents/signed-url', asyncHandler(documents.getSignedUrl));

module.exports = router;
