import { createClient } from '@supabase/supabase-js';
import { assertEnvVars } from '../middlewares/error.middleware.js';

let supabaseInstance = null;

/**
 * Lazily initialize and return the Supabase admin client.
 * Fails gracefully with a clear JSON error if env vars are missing.
 * @returns {import('@supabase/supabase-js').SupabaseClient}
 */
export function getSupabaseClient() {
  assertEnvVars(['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']);

  if (!supabaseInstance) {
    const normalizedUrl = process.env.SUPABASE_URL.trim()
      .replace(/\/rest\/v1\/?$/i, '')
      .replace(/\/+$/, '');

    supabaseInstance = createClient(
      normalizedUrl,
      process.env.SUPABASE_SERVICE_ROLE_KEY.trim(),
      {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
        },
      }
    );
  }

  return supabaseInstance;
}
