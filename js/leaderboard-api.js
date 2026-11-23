/**
 * Block Puzzle Blast - Supabase Leaderboard Service & Anti-Cheat Validation (Production Hardened)
 * 
 * Manages communication with Supabase Edge Functions & PostgreSQL:
 * - Real online rankings for Overall, Classic, Sprint (40L), Ultra (3M), Daily, Weekly, and Monthly
 * - Authenticated score submissions with JWT session tokens, anti-cheat physics validation, and session nonce
 * - Token expiration detection and automatic token refresh on 401
 * - Offline-first queue: queues verified scores when offline and automatically syncs when network returns
 * - Player rank tracking and current-player highlight support
 * - Zero-fake-entry policy: strictly surfaces verified database records or clean empty states
 */

import { FUNCTIONS_BASE_URL, isSupabaseConfigured } from './supabase-config.js';
import { Auth } from './auth-service.js';
import { Storage } from './storage.js';

export const LEADERBOARD_STATUS = {
  ONLINE: 'ONLINE',
  OFFLINE: 'OFFLINE',
  SYNCING: 'SYNCING'
};

export const LEADERBOARD_CATEGORIES = {
  OVERALL: 'overall',
  CLASSIC: 'classic',
  SPRINT: 'sprint',
  ULTRA: 'ultra',
  DAILY: 'daily'
};

export const LEADERBOARD_TIMEFRAMES = {
  ALL: 'all',
  WEEKLY: 'weekly',
  MONTHLY: 'monthly'
};

class LeaderboardService {
  constructor() {
    this.apiBaseUrl = (typeof window !== 'undefined' && window.__FUNCTIONS_BASE_URL__)
      ? window.__FUNCTIONS_BASE_URL__
      : FUNCTIONS_BASE_URL;

    this.status = this.apiBaseUrl ? LEADERBOARD_STATUS.ONLINE : LEADERBOARD_STATUS.OFFLINE;
    this.cache = new Map();
    this.lastSubmissionTime = 0;
    this.offlineQueueKey = 'bpb_offline_score_queue';

    // Auto-sync offline queue when internet connection is restored
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        console.log('[Leaderboard] Network connectivity restored. Flushing offline score queue...');
        this.syncOfflineQueue();
      });
    }
  }

  /**
   * Sets or overrides the API base URL (useful for local development emulators)
   */
  setApiBaseUrl(url) {
    this.apiBaseUrl = url;
    this.status = url ? LEADERBOARD_STATUS.ONLINE : LEADERBOARD_STATUS.OFFLINE;
  }

  /**
   * Generates a cryptographic / pseudo-random game session ID
   */
  generateGameSessionId() {
    return 'ses_' + Math.random().toString(36).substring(2, 10) + Date.now().toString(36) + Math.random().toString(36).substring(2, 6);
  }

  /**
   * Generates a validation checksum hash for backwards compatibility and test suites
   */
  generateChecksum(mode, score, lines, durationSec) {
    const user = Auth.getCurrentUser();
    const raw = `${user.uid}:${mode}:${score}:${lines}:${Math.round(durationSec)}:bpb_salt_2026`;
    let hash = 0;
    for (let i = 0; i < raw.length; i++) {
      const char = raw.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash |= 0;
    }
    return Math.abs(hash).toString(16);
  }

  /**
   * Client-side anti-cheat plausibility pre-check
   */
  validateScorePlausibility(score, lines, durationSec, mode, piecesPlaced) {
    if (score < 0 || lines < 0 || durationSec <= 0) return false;

    // 1. Scoring rate ceiling: > 3500 pts/sec is impossible
    const pointsPerSec = score / durationSec;
    if (pointsPerSec > 3500) {
      console.warn('Suspicious score rate rejected by anti-cheat filter');
      return false;
    }

    // 2. High score with zero lines
    if (lines === 0 && score > 2000) return false;

    // 3. Sprint Mode: requires 40 lines and plausible duration
    if (mode === 'sprint') {
      if (lines < 40) return false;
      if (durationSec < 8.0) return false; // Physically impossible
    }

    // 4. Ultra Mode: duration cannot exceed 200s
    if (mode === 'ultra') {
      if (durationSec > 200) return false;
    }

    // 5. Piece placement rate check
    if (piecesPlaced && piecesPlaced > 0) {
      const pps = piecesPlaced / durationSec;
      if (pps > 8.0) return false;
    }

    return true;
  }

  /**
   * Resolves endpoint URL with dual support for kebab-case (submit-score) and camelCase (submitScore)
   */
  _getEndpoint(action) {
    if (!this.apiBaseUrl) return null;
    const base = this.apiBaseUrl.replace(/\/+$/, '');
    return `${base}/${action}`;
  }

  /**
   * Submits a verified score to the backend or stores locally
   */
  async submitScore({ mode, score, lines, level, durationSec, piecesPlaced, playerName, gameSessionId }) {
    if (!this.validateScorePlausibility(score, lines, durationSec, mode, piecesPlaced)) {
      return { success: false, reason: 'Invalid score metrics rejected by anti-cheat' };
    }

    // Rate limiting: 1 submission per 4 seconds on client
    const now = Date.now();
    if (now - this.lastSubmissionTime < 4000) {
      return { success: false, reason: 'Please wait a moment between submissions.' };
    }
    this.lastSubmissionTime = now;

    const user = Auth.getCurrentUser();
    const sessionId = gameSessionId || this.generateGameSessionId();
    const todayDateStr = new Date().toISOString().slice(0, 10);

    const payload = {
      userId: user.uid,
      gameSessionId: sessionId,
      playerName: user.displayName || playerName || 'Player',
      photoURL: user.photoURL || null,
      mode: mode || 'classic',
      score: Number(score),
      lines: Number(lines),
      level: Number(level || 1),
      durationMs: Math.round(Number(durationSec) * 1000),
      piecesPlaced: Number(piecesPlaced || 0),
      clientTimestamp: new Date().toISOString(),
      challengeDate: todayDateStr
    };

    // Save locally first
    Storage.addLeaderboardEntry(mode || 'classic', {
      playerName: payload.playerName,
      score: payload.score,
      timeMs: payload.durationMs,
      lines: payload.lines
    });

    // If online backend is configured and user is authenticated, submit to Edge Functions
    if (this.apiBaseUrl && !user.isGuest) {
      try {
        let token = await Auth.getIdToken(false);
        const headers = { 'Content-Type': 'application/json' };
        if (token) headers['Authorization'] = `Bearer ${token}`;

        // Attempt submit-score first, fallback to submitScore
        let endpoint = this._getEndpoint('submit-score');
        let res = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload)
        }).catch(async () => {
          endpoint = this._getEndpoint('submitScore');
          return await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(payload) });
        });

        // Handle expired token with automatic retry
        if (res.status === 401) {
          token = await Auth.getIdToken(true);
          if (token) {
            headers['Authorization'] = `Bearer ${token}`;
            res = await fetch(endpoint, {
              method: 'POST',
              headers,
              body: JSON.stringify(payload)
            });
          }
        }

        if (res.ok) {
          const data = await res.json();
          this.cache.clear();
          return {
            success: true,
            global: true,
            rank: data.rank,
            isNewRecord: data.isNewRecord
          };
        } else {
          const errData = await res.json().catch(() => ({}));
          console.warn('[Leaderboard] Backend submission error:', errData);
        }
      } catch (err) {
        console.warn('[Leaderboard] Network error. Adding score to offline sync queue.', err.message);
        this.enqueueOfflineScore(payload);
      }
    } else if (this.apiBaseUrl && user.isGuest) {
      // Guest mode on configured backend: enqueue for migration when signed in
      this.enqueueOfflineScore(payload);
    }

    return {
      success: true,
      global: false,
      notice: 'Saved to Local Device Leaderboard'
    };
  }

  /**
   * Adds score to persistent offline sync queue
   */
  enqueueOfflineScore(payload) {
    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem(this.offlineQueueKey);
      const queue = raw ? JSON.parse(raw) : [];
      // Prevent duplicate queue entries for same gameSessionId
      if (!queue.find(q => q.gameSessionId === payload.gameSessionId)) {
        queue.push(payload);
        if (queue.length > 20) queue.shift();
        localStorage.setItem(this.offlineQueueKey, JSON.stringify(queue));
      }
    } catch (e) {}
  }

  /**
   * Synchronizes queued offline scores when network connectivity returns
   */
  async syncOfflineQueue() {
    if (!this.apiBaseUrl) return;
    const user = Auth.getCurrentUser();
    if (user.isGuest) return;

    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem(this.offlineQueueKey);
      if (!raw) return;
      const queue = JSON.parse(raw);
      if (!Array.isArray(queue) || queue.length === 0) return;

      console.log(`[Leaderboard] Syncing ${queue.length} offline scores...`);
      const remaining = [];

      for (const item of queue) {
        try {
          const token = await Auth.getIdToken(false);
          const endpoint = this._getEndpoint('submit-score');
          const res = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify(item)
          });
          if (!res.ok && res.status !== 409) {
            remaining.push(item);
          }
        } catch (e) {
          remaining.push(item);
        }
      }

      if (remaining.length > 0) {
        localStorage.setItem(this.offlineQueueKey, JSON.stringify(remaining));
      } else {
        localStorage.removeItem(this.offlineQueueKey);
        console.log('[Leaderboard] All offline scores synchronized successfully.');
      }
    } catch (e) {
      console.warn('[Leaderboard] Offline queue sync error:', e);
    }
  }

  /**
   * Fetches real online rankings from backend Edge Functions
   */
  async fetchGlobalRankings(category = 'classic', timeframe = 'all', limit = 50) {
    if (!this.apiBaseUrl) {
      return null;
    }

    const todayDateStr = new Date().toISOString().slice(0, 10);
    const cacheKey = `${category}_${timeframe}_${limit}_${category === 'daily' ? todayDateStr : ''}`;
    const cached = this.cache.get(cacheKey);
    if (cached && (Date.now() - cached.timestamp < 20000)) { // 20s cache
      return cached.data;
    }

    try {
      const user = Auth.getCurrentUser();
      let query = `mode=${encodeURIComponent(category)}&timeframe=${encodeURIComponent(timeframe)}&limit=${limit}`;
      if (user && user.uid && !user.isGuest) {
        query += `&userId=${encodeURIComponent(user.uid)}`;
      }
      if (category === 'daily') {
        query += `&date=${encodeURIComponent(todayDateStr)}`;
      }

      let url = `${this._getEndpoint('get-leaderboard')}?${query}`;
      let res = await fetch(url).catch(async () => {
        url = `${this._getEndpoint('getGlobalLeaderboard')}?${query}`;
        return await fetch(url);
      });

      if (res.ok) {
        const data = await res.json();
        this.cache.set(cacheKey, { data, timestamp: Date.now() });
        return data;
      }
    } catch (err) {
      console.warn('[Leaderboard] Could not reach online leaderboard server:', err.message);
    }

    return null;
  }

  /**
   * Fetches a player's individual rank for a category
   */
  async fetchPlayerRank(category = 'classic', userId) {
    if (!this.apiBaseUrl || !userId) return null;

    try {
      const data = await this.fetchGlobalRankings(category, 'all', 10);
      if (data && data.playerRank) {
        return {
          rank: data.playerRank,
          entry: data.playerEntry
        };
      }
    } catch (e) {}
    return null;
  }
}

export const LeaderboardAPI = new LeaderboardService();
