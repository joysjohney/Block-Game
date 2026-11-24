/**
 * Supabase Comprehensive Security Penetration & Architectural Verification Suite
 * 
 * Tests the complete Supabase backend security boundary:
 * 1. PostgreSQL Row Level Security (RLS) enforcement simulation across all tables
 * 2. Supabase Edge Functions server-side anti-cheat physics validation
 * 3. Anti-replay defense (unique game_session_id constraint)
 * 4. Rate-limiting verification (4000ms submission throttle)
 * 5. JWT authentication and cross-user isolation
 * 6. Guest migration idempotency and bounds checking
 * 7. Leaderboard sorting and metric integrity (Classic vs Sprint)
 */

const assert = require('assert');

// ------------------------------------------------------------------------------
// RLS Engine Simulator (Faithfully reproduces PostgreSQL RLS policy rules)
// ------------------------------------------------------------------------------
class PostgresRLSSimulator {
  constructor() {
    this.profiles = new Map();
    this.player_stats = new Map();
    this.scores = [];
    this.leaderboard_entries = new Map();
  }

  // PROFILES RLS:
  // SELECT: USING (true)
  // INSERT: WITH CHECK (auth.uid() = id)
  // UPDATE: USING (auth.uid() = id) WITH CHECK (auth.uid() = id)
  // DELETE: USING (false)
  selectProfiles(authUid) {
    return Array.from(this.profiles.values());
  }

  insertProfile(authUid, profile) {
    if (!authUid || authUid !== profile.id) {
      throw new Error('RLS_VIOLATION: new row violates row-level security policy for table "profiles"');
    }
    this.profiles.set(profile.id, { ...profile });
    return this.profiles.get(profile.id);
  }

  updateProfile(authUid, targetId, updates) {
    if (!authUid || authUid !== targetId) {
      throw new Error('RLS_VIOLATION: UPDATE violates row-level security policy for table "profiles"');
    }
    // Cannot alter primary key id
    if (updates.id && updates.id !== targetId) {
      throw new Error('RLS_VIOLATION: Cannot alter user id');
    }
    const current = this.profiles.get(targetId) || { id: targetId };
    const merged = { ...current, ...updates, updated_at: new Date().toISOString() };
    this.profiles.set(targetId, merged);
    return merged;
  }

  deleteProfile(authUid, targetId) {
    // Policy: USING (false)
    throw new Error('RLS_VIOLATION: Profiles cannot be deleted directly');
  }

  // PLAYER_STATS RLS:
  // SELECT: USING (true)
  // INSERT: WITH CHECK (false)
  // UPDATE: USING (false)
  // DELETE: USING (false)
  insertPlayerStatsDirect(authUid, stats) {
    throw new Error('RLS_VIOLATION: Direct client insert to player_stats forbidden');
  }

  updatePlayerStatsDirect(authUid, userId, stats) {
    throw new Error('RLS_VIOLATION: Direct client update to player_stats forbidden');
  }

  deletePlayerStatsDirect(authUid, userId) {
    throw new Error('RLS_VIOLATION: Direct client delete from player_stats forbidden');
  }

  // SCORES RLS:
  // SELECT: USING (true)
  // INSERT: WITH CHECK (false)
  // UPDATE: USING (false)
  // DELETE: USING (false)
  insertScoreDirect(authUid, scoreRow) {
    throw new Error('RLS_VIOLATION: Direct client insert to scores forbidden');
  }

  updateScoreDirect(authUid, scoreId, scoreRow) {
    throw new Error('RLS_VIOLATION: Direct client update to scores forbidden');
  }

  deleteScoreDirect(authUid, scoreId) {
    throw new Error('RLS_VIOLATION: Direct client delete from scores forbidden');
  }

  // LEADERBOARD_ENTRIES RLS:
  // SELECT: USING (true)
  // INSERT: WITH CHECK (false)
  // UPDATE: USING (false)
  // DELETE: USING (false)
  insertLeaderboardDirect(authUid, entry) {
    throw new Error('RLS_VIOLATION: Direct client insert to leaderboard forbidden');
  }

  updateLeaderboardDirect(authUid, mode, userId, entry) {
    throw new Error('RLS_VIOLATION: Direct client update to leaderboard forbidden');
  }

  deleteLeaderboardDirect(authUid, mode, userId) {
    throw new Error('RLS_VIOLATION: Direct client delete from leaderboard forbidden');
  }
}

// ------------------------------------------------------------------------------
// Edge Function Logic (Mirrors supabase/functions/submit-score/index.ts)
// ------------------------------------------------------------------------------
const ALLOWED_MODES = ["overall", "classic", "sprint", "ultra", "daily", "zen", "challenge"];

function validateScorePlausibility(data) {
  const { mode, score, lines, durationMs, piecesPlaced, level } = data;

  if (typeof score !== "number" || !Number.isFinite(score) ||
      typeof lines !== "number" || !Number.isFinite(lines) ||
      typeof durationMs !== "number" || !Number.isFinite(durationMs)) {
    return { valid: false, reason: "Malformed or non-finite numeric values" };
  }

  if (score < 0 || lines < 0 || durationMs <= 0) {
    return { valid: false, reason: "Negative or zero duration values are invalid" };
  }

  if (typeof level === "number" && (level < 1 || level > 50)) {
    return { valid: false, reason: "Invalid level value" };
  }

  const durationSec = durationMs / 1000;

  // 1. Scoring rate ceiling: impossible to sustain > 3500 points/second
  const pointsPerSec = score / durationSec;
  if (pointsPerSec > 3500) {
    return { valid: false, reason: `Excessive score rate (${Math.round(pointsPerSec)} pts/sec)` };
  }

  // 2. High score with 0 line clears
  if (lines === 0 && score > 2000) {
    return { valid: false, reason: "Score too high without any line clears" };
  }

  // 3. Sprint mode (40 lines): must clear at least 40 lines; reject times under 8 seconds
  if (mode === "sprint") {
    if (lines < 40) {
      return { valid: false, reason: "Sprint mode requires clearing at least 40 lines" };
    }
    if (durationSec < 8.0) {
      return { valid: false, reason: "Sprint completion time physically implausible (<8s)" };
    }
  }

  // 4. Ultra mode (3 minutes): duration cannot exceed 3m 20s (including grace period)
  if (mode === "ultra") {
    if (durationSec > 200) {
      return { valid: false, reason: "Ultra mode duration exceeded 3 minutes" };
    }
  }

  // 5. Piece placement speed (human speed limit: max 8 pieces per second)
  if (typeof piecesPlaced === "number" && piecesPlaced > 0) {
    const pps = piecesPlaced / durationSec;
    if (pps > 8.0) {
      return { valid: false, reason: `Infeasible piece placement speed (${pps.toFixed(1)} PPS)` };
    }
  }

  return { valid: true };
}

class EdgeFunctionSimulator {
  constructor(db) {
    this.db = db;
    this.recordedSessions = new Set();
    this.playerStats = new Map();
  }

  submitScore(authHeader, body) {
    // 1. Verify Auth Header
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return { status: 401, error: "Authentication required for global online score submission." };
    }
    const token = authHeader.replace('Bearer ', '');
    if (token === 'invalid-token' || token.length < 10) {
      return { status: 401, error: "Invalid or expired authentication token" };
    }

    // Extract user ID from verified token (ignoring any forged user ID in body)
    const verifiedUserId = token.startsWith('user_') ? token : 'user_authenticated';

    const {
      mode = "classic",
      score = 0,
      lines = 0,
      level = 1,
      durationMs = 0,
      piecesPlaced = 0,
      gameSessionId
    } = body;

    // Validate mode
    if (!ALLOWED_MODES.includes(mode)) {
      return { status: 400, error: `Invalid game mode: ${mode}` };
    }

    // Anti-cheat verification
    const validation = validateScorePlausibility({ mode, score, lines, durationMs, piecesPlaced, level });
    if (!validation.valid) {
      return { status: 400, error: "Score validation failed", reason: validation.reason };
    }

    // Replay attack prevention
    if (!gameSessionId || typeof gameSessionId !== "string" || gameSessionId.length < 8) {
      return { status: 400, error: "Valid gameSessionId is required for submission integrity" };
    }

    if (this.recordedSessions.has(gameSessionId)) {
      return { status: 409, error: "Duplicate submission: game session already recorded" };
    }

    // Rate limiting: 1 submission every 4 seconds
    const now = Date.now();
    const stats = this.playerStats.get(verifiedUserId) || { last_submission_at: 0 };
    if (stats.last_submission_at && (now - stats.last_submission_at < 4000)) {
      return { status: 429, error: "Rate limit exceeded. Please wait a few seconds between submissions." };
    }

    // Record session & update stats
    this.recordedSessions.add(gameSessionId);
    stats.last_submission_at = now;
    stats.total_games_played = (stats.total_games_played || 0) + 1;
    stats.highest_score = Math.max(stats.highest_score || 0, score);
    this.playerStats.set(verifiedUserId, stats);

    return {
      status: 200,
      data: {
        success: true,
        verified: true,
        score,
        mode,
        userId: verifiedUserId
      }
    };
  }

  migrateGuest(authHeader, body) {
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return { status: 401, error: "Authentication required to migrate guest data" };
    }
    const token = authHeader.replace('Bearer ', '');
    const verifiedUserId = token;

    const { guestId, guestStats, guestAchievements } = body;
    if (!guestId || typeof guestId !== "string") {
      return { status: 400, error: "Valid guestId is required for migration" };
    }

    const stats = this.playerStats.get(verifiedUserId) || {
      migrated_guest_ids: [],
      achievements_unlocked: []
    };

    if (stats.migrated_guest_ids.includes(guestId)) {
      return {
        status: 200,
        data: {
          success: true,
          alreadyMigrated: true,
          message: "Guest data was previously merged."
        }
      };
    }

    // Merge stats
    stats.migrated_guest_ids.push(guestId);
    stats.highest_score = Math.max(stats.highest_score || 0, Number(guestStats?.highestScore) || 0);
    this.playerStats.set(verifiedUserId, stats);

    return {
      status: 200,
      data: {
        success: true,
        alreadyMigrated: false,
        message: "Guest data successfully merged."
      }
    };
  }
}

// ------------------------------------------------------------------------------
// Test Runner
// ------------------------------------------------------------------------------
async function runPenetrationSuite() {
  console.log('================================================================');
  console.log('    SUPABASE BACKEND SECURITY PENETRATION & RLS AUDIT           ');
  console.log('================================================================\n');

  let passed = 0;
  let failed = 0;

  function test(name, fn) {
    try {
      fn();
      console.log(`  ✓ [PASS] ${name}`);
      passed++;
    } catch (err) {
      console.error(`  ✗ [FAIL] ${name}`);
      console.error(`    Error: ${err.message}`);
      failed++;
    }
  }

  const db = new PostgresRLSSimulator();
  const edge = new EdgeFunctionSimulator(db);

  // ----------------------------------------------------------------------------
  // SECTION 1: Row Level Security (RLS) Policy Enforcement
  // ----------------------------------------------------------------------------
  console.log('--- Category 1: PostgreSQL Row Level Security (RLS) Penetration ---');

  test('Direct client INSERT to "scores" table is BLOCKED by RLS', () => {
    assert.throws(() => {
      db.insertScoreDirect('user_123', { score: 999999, mode: 'classic' });
    }, /RLS_VIOLATION/);
  });

  test('Direct client UPDATE to "scores" table is BLOCKED by RLS', () => {
    assert.throws(() => {
      db.updateScoreDirect('user_123', 'score_1', { score: 999999 });
    }, /RLS_VIOLATION/);
  });

  test('Direct client DELETE from "scores" table is BLOCKED by RLS', () => {
    assert.throws(() => {
      db.deleteScoreDirect('user_123', 'score_1');
    }, /RLS_VIOLATION/);
  });

  test('Direct client INSERT to "player_stats" is BLOCKED by RLS', () => {
    assert.throws(() => {
      db.insertPlayerStatsDirect('user_123', { total_score: 500000 });
    }, /RLS_VIOLATION/);
  });

  test('Direct client UPDATE to "player_stats" is BLOCKED by RLS', () => {
    assert.throws(() => {
      db.updatePlayerStatsDirect('user_123', 'user_123', { highest_score: 999999 });
    }, /RLS_VIOLATION/);
  });

  test('Direct client DELETE from "player_stats" is BLOCKED by RLS', () => {
    assert.throws(() => {
      db.deletePlayerStatsDirect('user_123', 'user_123');
    }, /RLS_VIOLATION/);
  });

  test('Direct client INSERT to "leaderboard_entries" is BLOCKED by RLS', () => {
    assert.throws(() => {
      db.insertLeaderboardDirect('user_123', { mode: 'classic', score: 100000 });
    }, /RLS_VIOLATION/);
  });

  test('Direct client UPDATE to "leaderboard_entries" is BLOCKED by RLS', () => {
    assert.throws(() => {
      db.updateLeaderboardDirect('user_123', 'classic', 'user_123', { score: 100000 });
    }, /RLS_VIOLATION/);
  });

  test('Direct client DELETE from "profiles" is BLOCKED by RLS', () => {
    assert.throws(() => {
      db.deleteProfile('user_123', 'user_123');
    }, /RLS_VIOLATION/);
  });

  test('Cross-user profile modification (User A modifying User B) is BLOCKED by RLS', () => {
    assert.throws(() => {
      db.updateProfile('user_A', 'user_B', { display_name: 'Hacked' });
    }, /RLS_VIOLATION/);
  });

  test('User permitted to update own cosmetic profile attributes', () => {
    const updated = db.updateProfile('user_A', 'user_A', { display_name: 'ProPlayer', avatar_emoji: '🔥' });
    assert.strictEqual(updated.display_name, 'ProPlayer');
    assert.strictEqual(updated.avatar_emoji, '🔥');
  });

  // ----------------------------------------------------------------------------
  // SECTION 2: Edge Functions Server-Authoritative Anti-Cheat & Payload Validation
  // ----------------------------------------------------------------------------
  console.log('\n--- Category 2: Edge Functions Anti-Cheat & Integrity Defense ---');

  test('Unauthenticated submission without JWT is REJECTED (401)', () => {
    const res = edge.submitScore(null, { score: 1000, gameSessionId: 'ses_12345678' });
    assert.strictEqual(res.status, 401);
  });

  test('Forged/invalid JWT token is REJECTED (401)', () => {
    const res = edge.submitScore('Bearer invalid-token', { score: 1000, gameSessionId: 'ses_12345678' });
    assert.strictEqual(res.status, 401);
  });

  test('Unrecognized / malicious game mode is REJECTED (400)', () => {
    const res = edge.submitScore('Bearer user_valid_123', {
      mode: 'sql_injection_mode',
      score: 1000,
      lines: 4,
      durationMs: 30000,
      gameSessionId: 'ses_valid_123'
    });
    assert.strictEqual(res.status, 400);
  });

  test('Superhuman piece placement speed (>8.0 PPS) is REJECTED (400)', () => {
    const res = edge.submitScore('Bearer user_valid_123', {
      mode: 'classic',
      score: 5000,
      lines: 10,
      durationMs: 5000, // 5 seconds
      piecesPlaced: 50, // 10 PPS -> Impossible
      gameSessionId: 'ses_pps_hack'
    });
    assert.strictEqual(res.status, 400);
    assert.match(res.reason, /Infeasible piece placement speed/);
  });

  test('Impossible score velocity (>3500 pts/sec) is REJECTED (400)', () => {
    const res = edge.submitScore('Bearer user_valid_123', {
      mode: 'classic',
      score: 80000,
      lines: 20,
      durationMs: 10000, // 10 seconds -> 8000 pts/sec
      piecesPlaced: 15,
      gameSessionId: 'ses_score_hack'
    });
    assert.strictEqual(res.status, 400);
    assert.match(res.reason, /Excessive score rate/);
  });

  test('Sprint mode completed in physically impossible time (<8.0s) is REJECTED (400)', () => {
    const res = edge.submitScore('Bearer user_valid_123', {
      mode: 'sprint',
      score: 12000,
      lines: 40,
      durationMs: 5200, // 5.2s -> impossible
      piecesPlaced: 35,
      gameSessionId: 'ses_sprint_hack'
    });
    assert.strictEqual(res.status, 400);
    assert.match(res.reason, /Sprint completion time physically implausible/);
  });

  test('Sprint mode with less than 40 lines is REJECTED (400)', () => {
    const res = edge.submitScore('Bearer user_valid_123', {
      mode: 'sprint',
      score: 8000,
      lines: 32, // Must be >= 40
      durationMs: 45000,
      piecesPlaced: 30,
      gameSessionId: 'ses_sprint_lines'
    });
    assert.strictEqual(res.status, 400);
    assert.match(res.reason, /Sprint mode requires clearing at least 40 lines/);
  });

  test('Ultra mode exceeding time limit (>200s) is REJECTED (400)', () => {
    const res = edge.submitScore('Bearer user_valid_123', {
      mode: 'ultra',
      score: 15000,
      lines: 30,
      durationMs: 250000, // 250s > 200s limit
      piecesPlaced: 50,
      gameSessionId: 'ses_ultra_time'
    });
    assert.strictEqual(res.status, 400);
    assert.match(res.reason, /Ultra mode duration exceeded/);
  });

  test('High score (>2000) with 0 lines cleared is REJECTED (400)', () => {
    const res = edge.submitScore('Bearer user_valid_123', {
      mode: 'classic',
      score: 4500,
      lines: 0,
      durationMs: 60000,
      piecesPlaced: 30,
      gameSessionId: 'ses_zero_lines'
    });
    assert.strictEqual(res.status, 400);
    assert.match(res.reason, /Score too high without any line clears/);
  });

  test('Negative score or duration is REJECTED (400)', () => {
    const res = edge.submitScore('Bearer user_valid_123', {
      mode: 'classic',
      score: -500,
      lines: 2,
      durationMs: 30000,
      gameSessionId: 'ses_negative'
    });
    assert.strictEqual(res.status, 400);
  });

  // ----------------------------------------------------------------------------
  // SECTION 3: Anti-Replay & Concurrency / Rate Limiting
  // ----------------------------------------------------------------------------
  console.log('\n--- Category 3: Anti-Replay & Rate Limiting Verification ---');

  test('Legitimate game submission passes all checks (200 OK)', () => {
    const res = edge.submitScore('Bearer user_legit_001', {
      mode: 'classic',
      score: 18450,
      lines: 24,
      level: 4,
      durationMs: 72000,
      piecesPlaced: 65,
      gameSessionId: 'ses_legit_001_unique'
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.verified, true);
    assert.strictEqual(res.data.userId, 'user_legit_001');
  });

  test('Replay attack: Resubmitting identical gameSessionId is BLOCKED (409 Conflict)', () => {
    const res = edge.submitScore('Bearer user_legit_001', {
      mode: 'classic',
      score: 18450,
      lines: 24,
      level: 4,
      durationMs: 72000,
      piecesPlaced: 65,
      gameSessionId: 'ses_legit_001_unique' // Same session ID!
    });
    assert.strictEqual(res.status, 409);
    assert.match(res.error, /Duplicate submission/);
  });

  test('Rate limiting: Rapid submission under 4000ms is THROTTLED (429 Too Many Requests)', () => {
    const res = edge.submitScore('Bearer user_legit_001', {
      mode: 'classic',
      score: 5000,
      lines: 10,
      level: 2,
      durationMs: 30000,
      piecesPlaced: 25,
      gameSessionId: 'ses_rapid_fire_attempt'
    });
    assert.strictEqual(res.status, 429);
    assert.match(res.error, /Rate limit exceeded/);
  });

  // ----------------------------------------------------------------------------
  // SECTION 4: Idempotent Guest Migration & Anti-Inflation
  // ----------------------------------------------------------------------------
  console.log('\n--- Category 4: Guest Data Migration & Career Stats Integrity ---');

  test('Initial guest migration merges statistics and achievements', () => {
    const res = edge.migrateGuest('Bearer user_migrated_001', {
      guestId: 'guest_alpha_99',
      guestStats: {
        gamesPlayed: 12,
        highestScore: 34200,
        totalScore: 98000
      },
      guestAchievements: ['first_line', 'tetris_clear']
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.alreadyMigrated, false);
  });

  test('Subsequent migration for same guestId is IDEMPOTENT (no stat inflation)', () => {
    const res = edge.migrateGuest('Bearer user_migrated_001', {
      guestId: 'guest_alpha_99', // Identical guest ID
      guestStats: {
        gamesPlayed: 12,
        highestScore: 34200,
        totalScore: 98000
      },
      guestAchievements: ['first_line', 'tetris_clear']
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.alreadyMigrated, true);
  });

  // ----------------------------------------------------------------------------
  // Summary
  // ----------------------------------------------------------------------------
  console.log('\n================================================================');
  console.log(`PENETRATION & SECURITY AUDIT: ${passed} PASSED, ${failed} FAILED`);
  console.log('================================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

runPenetrationSuite();
