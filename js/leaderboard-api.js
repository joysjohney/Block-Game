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
    this.batchCooldownUntil = 0;
    this._isSyncing = false;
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
            isNewRecord: data.isNewRecord,
            alreadyRecorded: Boolean(data.alreadyRecorded)
          };
        } else {
          const errData = await res.json().catch(() => ({}));
          console.warn('[Leaderboard] Backend submission error:', res.status, errData);
          if (res.status === 429 || res.status >= 500) {
            this.enqueueOfflineScore(payload);
          }
        }
      } catch (err) {
        console.warn('[Leaderboard] Network error. Adding score to offline sync queue.', err.message);
        this.enqueueOfflineScore(payload);
      }
    } else if (this.apiBaseUrl && (!user || user.isGuest)) {
      // Guest mode: keep scores local-only and queue for eligible post-login migration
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
   * Sends a single batch request with automatic 401 token refresh
   */
  async _postBatch(batch, token) {
    const endpoint = this._getEndpoint('submit-score');
    let currentToken = token;
    const makeHeaders = (tok) => {
      const headers = { 'Content-Type': 'application/json' };
      if (tok) headers['Authorization'] = `Bearer ${tok}`;
      return headers;
    };

    let res = await fetch(endpoint, {
      method: 'POST',
      headers: makeHeaders(currentToken),
      body: JSON.stringify({ batch })
    });

    if (res.status === 401) {
      currentToken = await Auth.getIdToken(true);
      if (currentToken) {
        res = await fetch(endpoint, {
          method: 'POST',
          headers: makeHeaders(currentToken),
          body: JSON.stringify({ batch })
        });
      }
    }

    return { res, token: currentToken };
  }

  /**
   * Processes a 200 batchResults response, returning items that must be retained for retry.
   * If batchResults is missing or malformed, retains the entire chunk safely.
   */
  _partitionBatchResults(chunk, batchResults) {
    if (!Array.isArray(batchResults)) {
      return [...chunk];
    }

    const resultById = new Map();
    for (const r of batchResults) {
      if (r && typeof r.gameSessionId === 'string') {
        resultById.set(r.gameSessionId, r);
      }
    }

    const retain = [];
    for (const item of chunk) {
      const r = resultById.get(item.gameSessionId);
      // Missing result or transient server error (>= 500) -> keep for retry
      if (!r || Number(r.status) >= 500) {
        retain.push(item);
      }
      // status === 200 (success or alreadyRecorded) and per-item status === 400 (poison-pill) are removed
    }
    return retain;
  }

  /**
   * Split-retry recovery when a multi-item batch is rejected with envelope HTTP 400.
   * Never discards unprocessed items on an envelope-level HTTP 400.
   * Stops immediately on 429 cooldown or 5xx/network error to preserve remaining items.
   */
  async retryBatchWithSplit(chunk, token) {
    if (!Array.isArray(chunk) || chunk.length === 0) {
      return { retain: [], cooldownHit: false, token };
    }

    // For a 1-item chunk, do not discard on envelope 400 (item was not processed);
    // only a 200 response with per-item batchResults[0].status === 400 can evict a poison pill.
    if (chunk.length === 1) {
      try {
        const { res, token: nextToken } = await this._postBatch(chunk, token);
        token = nextToken;
        if (res.ok) {
          const data = await res.json().catch(() => null);
          return { retain: this._partitionBatchResults(chunk, data?.batchResults), cooldownHit: false, token };
        }
        if (res.status === 429) {
          this.batchCooldownUntil = Date.now() + 60000;
          return { retain: chunk, cooldownHit: true, token };
        }
        return { retain: chunk, cooldownHit: false, token };
      } catch {
        return { retain: chunk, cooldownHit: false, token };
      }
    }

    const mid = Math.ceil(chunk.length / 2);
    const halves = [chunk.slice(0, mid), chunk.slice(mid)];
    const retainAll = [];
    let cooldownHit = false;

    for (let i = 0; i < halves.length; i++) {
      const sub = halves[i];
      if (cooldownHit) {
        retainAll.push(...sub);
        continue;
      }

      try {
        const { res, token: nextToken } = await this._postBatch(sub, token);
        token = nextToken;
        if (res.ok) {
          const data = await res.json().catch(() => null);
          retainAll.push(...this._partitionBatchResults(sub, data?.batchResults));
        } else if (res.status === 429) {
          this.batchCooldownUntil = Date.now() + 60000;
          cooldownHit = true;
          retainAll.push(...sub);
        } else if (res.status === 400) {
          const subRes = await this.retryBatchWithSplit(sub, token);
          token = subRes.token;
          cooldownHit = subRes.cooldownHit;
          retainAll.push(...subRes.retain);
        } else {
          retainAll.push(...sub);
        }
      } catch {
        retainAll.push(...sub);
      }
    }

    return { retain: retainAll, cooldownHit, token };
  }

  /**
   * Synchronizes queued offline scores in batches when network connectivity returns
   */
  async syncOfflineQueue() {
    if (!this.apiBaseUrl || this._isSyncing) return;
    if (Date.now() < this.batchCooldownUntil) return;
    const user = Auth.getCurrentUser();
    if (!user || user.isGuest) return;

    this._isSyncing = true;
    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem(this.offlineQueueKey);
      if (!raw) return;
      const queue = JSON.parse(raw);
      if (!Array.isArray(queue) || queue.length === 0) return;

      console.log(`[Leaderboard] Syncing ${queue.length} offline scores in batch mode...`);
      let token = await Auth.getIdToken(false);
      const remaining = [];
      let cooldownHit = false;

      for (let i = 0; i < queue.length; i += 20) {
        const chunk = queue.slice(i, i + 20);
        if (cooldownHit) {
          remaining.push(...chunk);
          continue;
        }

        try {
          const { res, token: nextToken } = await this._postBatch(chunk, token);
          token = nextToken;

          if (res.ok) {
            const data = await res.json().catch(() => ({}));
            remaining.push(...this._partitionBatchResults(chunk, data.batchResults));
            this.cache.clear();
          } else if (res.status === 429) {
            this.batchCooldownUntil = Date.now() + 60000;
            cooldownHit = true;
            remaining.push(...chunk);
          } else if (res.status === 400) {
            const splitRes = await this.retryBatchWithSplit(chunk, token);
            token = splitRes.token;
            cooldownHit = splitRes.cooldownHit;
            remaining.push(...splitRes.retain);
          } else {
            // 401, 500, 502, etc. -> retain entire chunk
            remaining.push(...chunk);
          }
        } catch {
          remaining.push(...chunk);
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
    } finally {
      this._isSyncing = false;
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
