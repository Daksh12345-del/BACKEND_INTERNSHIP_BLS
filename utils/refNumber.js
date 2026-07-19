// Generates a booking/application reference number server-side.
// Never trust one supplied by the frontend — a client could send a
// duplicate, a predictable one, or one belonging to someone else.
function generateRefNumber() {
  return (
    'BLS-' + Date.now().toString(36).toUpperCase().slice(-5) +
    '-' + Math.random().toString(36).slice(2, 5).toUpperCase()
  );
}

module.exports = { generateRefNumber };
