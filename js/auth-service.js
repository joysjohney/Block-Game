/**
 * Block Puzzle Blast - Supabase Authentication & Google Sign-In Service
 * 
 * Provides unified player authentication:
 * - Google Sign-In via Supabase OAuth (GoTrue)
 * - Persistent sessions via Supabase Auth with automatic token refresh
 * - Guest mode with persistent local guest identity
 * - User profile picture & display name management
 * - Secure JWT session token generation for backend Edge Functions
 * - Concurrent sign-in debounce locks
 * - Offline-first resilience (game remains fully playable without Supabase)
 */

import { SUPABASE_CONFIG, isSupabaseConfigured } from './supabase-config.js';

export const AUTH_STATUS = {
  INITIALIZING: 'INITIALIZING',
  AUTHENTICATED: 'AUTHENTICATED',
  GUEST: 'GUEST',
  UNCONFIGURED: 'UNCONFIGURED',
  ERROR: 'ERROR'
};

const GUEST_ID_KEY = 'bpb_guest_id';
const GUEST_SESSION_KEY = 'bpb_guest_session';
const GUEST_ID_REGEX = /^guest_[A-Za-z0-9_-]{8,64}$/;
const GUEST_SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 days

class AuthService {
  constructor() {
    this.status = AUTH_STATUS.INITIALIZING;
    this.user = null;
    this.session = null;
    this.supabase = null;
    this.listeners = new Set();
    this.guestSession = this.loadOrCreateGuestSession();
    this.guestId = this.guestSession.guestId;
    this.initPromise = null;
    this.isSigningIn = false;
  }

  /**
   * Generates a cryptographically secure guest identifier
   */
  generateSecureGuestId() {
    const gCrypto = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
    if (gCrypto && typeof gCrypto.randomUUID === 'function') {
      return `guest_${gCrypto.randomUUID().replace(/-/g, '')}`;
    }
    if (gCrypto && typeof gCrypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      gCrypto.getRandomValues(bytes);
      const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
      return `guest_${hex}`;
    }
    throw new Error('Cryptographically secure random generator is unavailable');
  }

  /**
   * Loads, validates, or creates a persistent guest session with TTL handling
   */
  loadOrCreateGuestSession() {
    const now = Date.now();
    try {
      if (typeof localStorage !== 'undefined') {
        const storedId = localStorage.getItem(GUEST_ID_KEY);
        const rawSession = localStorage.getItem(GUEST_SESSION_KEY);
        let parsed = null;
        if (rawSession) {
          try {
            parsed = JSON.parse(rawSession);
          } catch {
            parsed = null;
          }
        }

        const isIdValid = typeof storedId === 'string' && GUEST_ID_REGEX.test(storedId);
        const isSessionValid = parsed &&
          typeof parsed === 'object' &&
          parsed.guestId === storedId &&
          typeof parsed.expiresAt === 'number' &&
          parsed.expiresAt > now;

        if (isIdValid && (!rawSession || isSessionValid)) {
          const validSession = isSessionValid ? parsed : {
            guestId: storedId,
            createdAt: now,
            expiresAt: now + GUEST_SESSION_TTL_MS,
            guestAccepted: false
          };
          validSession.expiresAt = now + GUEST_SESSION_TTL_MS;
          localStorage.setItem(GUEST_SESSION_KEY, JSON.stringify(validSession));
          return validSession;
        }

        // Missing, invalid, or expired guest session -> issue a fresh cryptographic guest ID
        const freshId = this.generateSecureGuestId();
        const freshSession = {
          guestId: freshId,
          createdAt: now,
          expiresAt: now + GUEST_SESSION_TTL_MS,
          guestAccepted: false
        };
        localStorage.setItem(GUEST_ID_KEY, freshId);
        localStorage.setItem(GUEST_SESSION_KEY, JSON.stringify(freshSession));
        return freshSession;
      }
    } catch (e) {
      // Storage access blocked / private mode fallback
    }
    return {
      guestId: this.generateSecureGuestId(),
      createdAt: now,
      expiresAt: now + GUEST_SESSION_TTL_MS,
      guestAccepted: false
    };
  }

  /**
   * Backwards-compatible helper returning the active persistent guest ID
   */
  loadOrCreateGuestId() {
    this.guestSession = this.loadOrCreateGuestSession();
    this.guestId = this.guestSession.guestId;
    return this.guestId;
  }

  /**
   * Explicitly enters Guest Mode and persists the guest session acknowledgment
   */
  enterGuestMode() {
    if (this.isAuthenticated()) {
      return { success: true, isGuest: false, user: this.getCurrentUser() };
    }
    this.guestSession = this.loadOrCreateGuestSession();
    this.guestSession.guestAccepted = true;
    this.guestSession.expiresAt = Date.now() + GUEST_SESSION_TTL_MS;
    this.guestId = this.guestSession.guestId;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(GUEST_ID_KEY, this.guestId);
        localStorage.setItem(GUEST_SESSION_KEY, JSON.stringify(this.guestSession));
      }
    } catch (e) {}
    if (this.status === AUTH_STATUS.INITIALIZING) {
      this.status = AUTH_STATUS.GUEST;
    }
    this.notifyListeners();
    return { success: true, isGuest: true, user: this.getCurrentUser() };
  }

  isGuestSessionAccepted() {
    return Boolean(this.guestSession && this.guestSession.guestAccepted);
  }

  _setSupabaseUser(user, session) {
    if (!user) {
      this.user = null;
      this.session = null;
      this.status = AUTH_STATUS.GUEST;
      return;
    }

    const meta = user.user_metadata || {};
    this.user = {
      uid: user.id,
      displayName: meta.full_name || meta.name || user.email?.split('@')[0] || 'Player',
      email: user.email,
      photoURL: meta.avatar_url || null,
      isAnonymous: false,
      isGuest: false,
      metadata: {
        creationTime: user.created_at,
        lastSignInTime: user.last_sign_in_at
      }
    };
    this.session = session;
    this.status = AUTH_STATUS.AUTHENTICATED;
  }

  /**
   * Initializes Supabase Authentication if configured
   */
  async init() {
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      if (!isSupabaseConfigured()) {
        console.info('[Auth] Supabase not configured yet. Operating in Local Guest Mode.');
        this.status = AUTH_STATUS.UNCONFIGURED;
        this.notifyListeners();
        return;
      }

      try {
        // Dynamically import Supabase ESM from official CDN or local environment
        let createClient;
        if (typeof window !== 'undefined' && window.supabase && window.supabase.createClient) {
          createClient = window.supabase.createClient;
        } else {
          const mod = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
          createClient = mod.createClient;
        }

        this.supabase = createClient(SUPABASE_CONFIG.supabaseUrl, SUPABASE_CONFIG.supabaseAnonKey);

        // Fetch active session if persisted
        const { data: { session }, error: sessionError } = await this.supabase.auth.getSession();
        if (!sessionError && session && session.user) {
          this._setSupabaseUser(session.user, session);
          console.log('[Auth] Active Supabase session verified for:', this.user.displayName, `(${this.user.uid})`);
        } else {
          this.user = null;
          this.session = null;
          this.status = AUTH_STATUS.GUEST;
          console.log('[Auth] User unauthenticated. Active as Guest:', this.guestId);
        }

        // Listen for persistent auth state changes (OAuth redirect, sign-in, token refresh, sign-out)
        this.supabase.auth.onAuthStateChange((event, newSession) => {
          console.log('[Auth] Supabase Auth event:', event);
          if (newSession && newSession.user) {
            this._setSupabaseUser(newSession.user, newSession);
          } else {
            this.user = null;
            this.session = null;
            this.status = AUTH_STATUS.GUEST;
          }
          this.notifyListeners();
        });

      } catch (err) {
        console.warn('[Auth] Supabase Auth unavailable (offline or CDN blocked):', err);
        this.status = AUTH_STATUS.ERROR;
        this.notifyListeners();
      }
    })();

    return this.initPromise;
  }

  /**
   * Signs in with Google account via Supabase OAuth
   */
  async signInWithGoogle() {
    if (this.isSigningIn) {
      return { success: false, cancelled: true, error: 'Sign-in already in progress. Please wait.' };
    }

    if (!isSupabaseConfigured()) {
      return {
        success: false,
        error: 'Supabase credentials are not yet configured in js/supabase-config.js. Follow SUPABASE_SETUP_GUIDE.md.'
      };
    }

    this.isSigningIn = true;

    try {
      await this.init();

      if (!this.supabase) {
        return { success: false, error: 'Authentication engine is offline or unavailable.' };
      }

      const redirectUrl = (typeof window !== 'undefined')
        ? window.location.origin + window.location.pathname
        : undefined;

      const { data, error } = await this.supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: redirectUrl,
          queryParams: {
            prompt: 'select_account'
          }
        }
      });

      if (error) throw error;

      return {
        success: true,
        redirecting: true,
        url: data?.url
      };
    } catch (err) {
      console.error('[Auth] Supabase Google Sign-in error:', err);
      return { success: false, error: err.message || 'Failed to sign in with Google.' };
    } finally {
      this.isSigningIn = false;
    }
  }

  /**
   * Signs out the current authenticated user
   */
  async signOut() {
    if (this.supabase) {
      try {
        await this.supabase.auth.signOut();
      } catch (err) {
        console.warn('[Auth] Sign-out warning:', err.message);
      }
    }
    this.user = null;
    this.session = null;
    this.status = AUTH_STATUS.GUEST;
    this.notifyListeners();
    return { success: true };
  }

  /**
   * Fetches Supabase session JWT for secure server-side Edge Function calls.
   * Supports forceRefresh when dealing with expired tokens.
   */
  async getIdToken(forceRefresh = false) {
    if (this.supabase) {
      try {
        if (forceRefresh) {
          const { data: { session }, error } = await this.supabase.auth.refreshSession();
          if (!error && session) {
            this.session = session;
            return session.access_token;
          }
        }
        const { data: { session } } = await this.supabase.auth.getSession();
        if (session) {
          this.session = session;
          return session.access_token;
        }
      } catch (e) {
        console.warn('[Auth] Failed to refresh session token:', e);
      }
    }
    return null;
  }

  /**
   * Returns current user representation (or guest fallback)
   */
  getCurrentUser() {
    if (this.user) {
      return {
        ...this.user,
        isGuest: false
      };
    }

    // Guest fallback
    return {
      uid: this.guestId,
      displayName: 'Guest Player',
      email: null,
      photoURL: null,
      isAnonymous: true,
      isGuest: true,
      metadata: {
        creationTime: new Date(this.guestSession?.createdAt || Date.now()).toISOString()
      }
    };
  }

  /**
   * Subscribes a listener to authentication state updates.
   * Returns an unsubscribe function.
   */
  onAuthStateChanged(callback) {
    if (typeof callback !== 'function') return () => {};
    this.listeners.add(callback);

    // Execute immediately with current state
    try {
      callback(this.getCurrentUser(), this.status);
    } catch (e) {
      console.error('[Auth] Error in auth listener callback:', e);
    }

    return () => {
      this.listeners.delete(callback);
    };
  }

  notifyListeners() {
    const user = this.getCurrentUser();
    this.listeners.forEach(cb => {
      try {
        cb(user, this.status);
      } catch (err) {
        console.error('[Auth] Error notifying listener:', err);
      }
    });
  }

  isAuthenticated() {
    return this.status === AUTH_STATUS.AUTHENTICATED && this.user !== null;
  }
}

export const Auth = new AuthService();
