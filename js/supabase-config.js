/**
 * Block Puzzle Blast - Supabase Configuration & Environment Detection
 * 
 * Free Tier Backend Configuration:
 * 1. Create a Supabase project at https://supabase.com/ (Free Plan)
 * 2. Get your Project URL and anon public key from Project Settings -> API.
 * 3. Replace the placeholder values below with your real Supabase credentials,
 *    OR define `window.__SUPABASE_CONFIG__` before loading this script.
 * 
 * NOTE: The anon key is a safe public client identifier for Row Level Security.
 * Never put your service_role key into this frontend file.
 */

const DEFAULT_CONFIG = {
  supabaseUrl: "https://qaqjfcmifxxsbwarismi.supabase.co",
  supabaseAnonKey: "sb_publishable_DumniRB-u7ZBeDstE4VBSg_pLco16Nl"
};

export const SUPABASE_CONFIG = (typeof window !== 'undefined' && window.__SUPABASE_CONFIG__)
  ? window.__SUPABASE_CONFIG__
  : DEFAULT_CONFIG;

/**
 * Checks whether valid Supabase credentials have been configured
 */
export function isSupabaseConfigured() {
  return Boolean(
    SUPABASE_CONFIG &&
    SUPABASE_CONFIG.supabaseUrl &&
    !SUPABASE_CONFIG.supabaseUrl.includes("YOUR_PROJECT_ID") &&
    SUPABASE_CONFIG.supabaseAnonKey &&
    SUPABASE_CONFIG.supabaseAnonKey !== "YOUR_SUPABASE_ANON_KEY"
  );
}

/**
 * Supabase Edge Functions base URL for online score validation & global leaderboards
 */
export const FUNCTIONS_BASE_URL = (typeof window !== 'undefined' && window.__FUNCTIONS_BASE_URL__)
  ? window.__FUNCTIONS_BASE_URL__
  : (isSupabaseConfigured() ? `${SUPABASE_CONFIG.supabaseUrl}/functions/v1` : null);
