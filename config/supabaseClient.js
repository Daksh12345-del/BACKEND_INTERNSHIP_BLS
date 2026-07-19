// ════════════════════════════════════════════════════════════
//  config/supabaseClient.js
//
//  One Supabase admin client, created once. Previously this exact
//  `createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)` call was
//  duplicated in userRoutes.js, adminRoutes.js, and rehash-admins.js —
//  harmless functionally (each call is cheap), but three copies of a
//  security-sensitive client meant three places to remember to keep
//  in sync if the client config ever needs a change (timeouts, auth
//  options, etc). Now there's one.
// ════════════════════════════════════════════════════════════

const { createClient } = require('@supabase/supabase-js');
const env = require('./env');

const supabaseAdmin = createClient(env.supabase.url, env.supabase.serviceRoleKey);

module.exports = supabaseAdmin;
