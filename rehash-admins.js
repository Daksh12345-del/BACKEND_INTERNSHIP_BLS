// One-time script: hashes any plaintext admin_users.password rows
// left over from before bcrypt hashing was enforced everywhere
// (login + the admin_users insert/update path both hash now — see
// controllers/adminDbController.js). Safe to re-run: rows already
// hashed (bcrypt hashes start with "$2") are skipped.
const bcrypt = require('bcrypt');
const supabaseAdmin = require('./config/supabaseClient');

async function run() {
  const { data: admins, error } = await supabaseAdmin.from('admin_users').select('email, password');
  if (error) throw error;

  for (const admin of admins) {
    if (admin.password && admin.password.startsWith('$2')) continue; // already hashed
    const hashed = await bcrypt.hash(admin.password, 10);
    await supabaseAdmin.from('admin_users').update({ password: hashed }).eq('email', admin.email);
    console.log('Updated:', admin.email);
  }
  console.log('All done!');
}

run().catch((err) => {
  console.error('[rehash-admins failed]', err);
  process.exit(1);
});
