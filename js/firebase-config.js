/**
 * [LEGACY - MIGRATED TO SUPABASE]
 * Block Puzzle Blast - Firebase Configuration (Preserved for rollback safety)
 * Active backend is now configured via js/supabase-config.js
 */

const DEFAULT_CONFIG = {
  apiKey: "YOUR_API_KEY",
  authDomain: "YOUR_PROJECT_ID.firebaseapp.com",
  projectId: "YOUR_PROJECT_ID",
  storageBucket: "YOUR_PROJECT_ID.firebasestorage.app",
  messagingSenderId: "YOUR_MESSAGING_SENDER_ID",
  appId: "YOUR_APP_ID"
};

export const FIREBASE_CONFIG = (typeof window !== 'undefined' && window.__FIREBASE_CONFIG__)
  ? window.__FIREBASE_CONFIG__
  : DEFAULT_CONFIG;

/**
 * Checks whether valid Firebase credentials have been configured
 */
export function isFirebaseConfigured() {
  return Boolean(
    FIREBASE_CONFIG &&
    FIREBASE_CONFIG.apiKey &&
    FIREBASE_CONFIG.apiKey !== "YOUR_API_KEY" &&
    FIREBASE_CONFIG.projectId &&
    FIREBASE_CONFIG.projectId !== "YOUR_PROJECT_ID"
  );
}

/**
 * Cloud Functions base URL for online score validation & global leaderboards
 */
export const FUNCTIONS_BASE_URL = (typeof window !== 'undefined' && window.__FUNCTIONS_BASE_URL__)
  ? window.__FUNCTIONS_BASE_URL__
  : (isFirebaseConfigured() ? `https://${FIREBASE_CONFIG.projectId}.web.app/api` : null);
