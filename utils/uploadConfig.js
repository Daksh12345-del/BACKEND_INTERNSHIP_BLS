const multer = require('multer');

// Applicant document uploads (visa/appointment docs): 5MB cap.
const userUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

// Admin storage uploads (broader use, e.g. re-uploading on an
// applicant's behalf): 10MB cap.
const adminUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

module.exports = { userUpload, adminUpload };
