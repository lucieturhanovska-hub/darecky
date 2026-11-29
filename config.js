// Dárečky – connection settings.
// Fill in from Supabase dashboard → Project Settings → API (or "API Keys").
// The anon / publishable key is meant to be public: data is protected by
// row level security in supabase/schema.sql. NEVER put the service_role /
// secret key here.
window.DARECKY_CONFIG = {
  SUPABASE_URL: 'https://YOUR-PROJECT-REF.supabase.co',
  SUPABASE_ANON_KEY: 'YOUR-ANON-OR-PUBLISHABLE-KEY',
  LOGIN_DOMAIN: 'darecky.local', // must match LOGIN_DOMAIN in the admin-members edge function
};
