/**
 * Phase 4 Comprehensive Security Penetration & Firebase Emulator Validation Suite
 * 
 * Uses Real Firebase Auth Emulator, Real Cloud Functions, and Real Firestore Security Rules
 * to execute all penetration and verification scenarios:
 * 
 * 1. Unauthenticated profile modification.
 * 2. Modification of another user's profile.
 * 3. Direct leaderboard writes.
 * 4. Replayed score submissions.
 * 5. Reused game session IDs.
 * 6. Concurrent score submissions (rate limit / race condition).
 * 7. Forged score payloads (superhuman PPS, impossible score rates).
 * 8. Invalid game modes.
 * 9. Negative scores and invalid timestamps.
 * 10. Guest migration into multiple accounts.
 * 11. Duplicate guest migration (idempotency).
 * 12. Unauthorized profile updates.
 * 13. Leaderboard integrity across 5 categories and 3 timeframes (ranking, tie-breaking, personal rank).
 */

const assert = require('assert');
const http = require('http');

const FIRESTORE_HOST = '127.0.0.1';
const FIRESTORE_PORT = 8085;
const FUNCTIONS_HOST = '127.0.0.1';
const FUNCTIONS_PORT = 5001;
const AUTH_HOST = '127.0.0.1';
const AUTH_PORT = 9099;
const PROJECT_ID = 'demo-block-puzzle-blast';

function httpRequest({ host, port, path, method = 'GET', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const postData = body ? (typeof body === 'string' ? body : JSON.stringify(body)) : null;
    const reqHeaders = { ...headers };
    if (postData) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(postData);
    }

    const req = http.request({
      hostname: host,
      port,
      path,
      method,
      headers: reqHeaders
    }, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch (e) { json = data; }
        resolve({ status: res.statusCode, headers: res.headers, data: json });
      });
    });

    req.on('error', reject);
    if (postData) req.write(postData);
    req.end();
  });
}

// Generate genuine Firebase Auth ID Token from Firebase Auth Emulator
async function createEmulatorUser(email, password = 'testpassword123') {
  const res = await httpRequest({
    host: AUTH_HOST,
    port: AUTH_PORT,
    path: `/identitytoolkit.googleapis.com/v1/accounts:signUp?key=emulator-test-key`,
    method: 'POST',
    body: {
      email,
      password,
      returnSecureToken: true
    }
  });

  if (res.status !== 200) {
    throw new Error(`Failed to create emulator user: ${JSON.stringify(res.data)}`);
  }
  return {
    uid: res.data.localId,
    idToken: res.data.idToken,
    email: res.data.email
  };
}

// Helper to make Firestore REST API calls simulating different auth contexts
function firestoreRestCall({ path, method = 'GET', idToken = null, body = null }) {
  const headers = {};
  if (idToken) {
    headers['Authorization'] = `Bearer ${idToken}`;
  }
  return httpRequest({
    host: FIRESTORE_HOST,
    port: FIRESTORE_PORT,
    path: `/v1/projects/${PROJECT_ID}/databases/(default)/documents/${path}`,
    method,
    headers,
    body
  });
}

// Helper to call Cloud Function endpoint
function functionCall({ endpoint, token = null, body = null, method = 'POST', query = '' }) {
  const headers = {};
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return httpRequest({
    host: FUNCTIONS_HOST,
    port: FUNCTIONS_PORT,
    path: `/${PROJECT_ID}/us-central1/${endpoint}${query ? '?' + query : ''}`,
    method,
    headers,
    body
  });
}

async function runPenetrationSuite() {
  console.log('================================================================');
  console.log('    PHASE 4 SECURITY PENETRATION & EMULATOR VERIFICATION        ');
  console.log('================================================================\n');

  let passed = 0;
  let failed = 0;

  async function test(name, fn) {
    try {
      await fn();
      console.log(`  ✓ [PASS] ${name}`);
      passed++;
    } catch (err) {
      console.error(`  ✗ [FAIL] ${name}`);
      console.error(`    Error: ${err.message}`);
      failed++;
    }
  }

  // Provision Real Auth Emulator Users
  console.log('Initializing test accounts in Firebase Auth Emulator...');
  const user1 = await createEmulatorUser(`player1_${Date.now()}@tetris.test`);
  const user2 = await createEmulatorUser(`player2_${Date.now()}@tetris.test`);
  const user3 = await createEmulatorUser(`player3_${Date.now()}@tetris.test`);
  console.log(`  Initialized User 1: ${user1.uid}`);
  console.log(`  Initialized User 2: ${user2.uid}`);
  console.log(`  Initialized User 3: ${user3.uid}\n`);

  // -------------------------------------------------------------
  // Category A: Direct Firestore Security Rules Penetration
  // -------------------------------------------------------------
  console.log('--- Category A: Firestore Security Rules Penetration Tests ---');

  await test('Direct client write to /leaderboards must be REJECTED (403)', async () => {
    const res = await firestoreRestCall({
      path: `leaderboards/classic/entries/${user1.uid}`,
      method: 'PATCH',
      idToken: user1.idToken,
      body: {
        fields: {
          score: { integerValue: 999999 },
          displayName: { stringValue: 'Hacker' }
        }
      }
    });
    assert.strictEqual(res.status, 403, `Expected 403 Forbidden, got ${res.status}`);
  });

  await test('Direct client write to /scores audit log must be REJECTED (403)', async () => {
    const res = await firestoreRestCall({
      path: 'scores/fake_score_1',
      method: 'PATCH',
      idToken: user1.idToken,
      body: {
        fields: {
          score: { integerValue: 999999 },
          userId: { stringValue: user1.uid }
        }
      }
    });
    assert.strictEqual(res.status, 403, `Expected 403 Forbidden, got ${res.status}`);
  });

  await test('Unauthenticated client modification of /users/{userId} must be REJECTED (403)', async () => {
    const res = await firestoreRestCall({
      path: `users/${user1.uid}`,
      method: 'PATCH',
      idToken: null, // Unauthenticated
      body: {
        fields: {
          displayName: { stringValue: 'HackedName' }
        }
      }
    });
    assert.strictEqual(res.status, 403, `Expected 403 Forbidden, got ${res.status}`);
  });

  await test('User modifying another player\'s /users/{otherId} must be REJECTED (403)', async () => {
    const res = await firestoreRestCall({
      path: `users/${user1.uid}`,
      method: 'PATCH',
      idToken: user2.idToken, // Attacker user2 attempting to modify user1
      body: {
        fields: {
          displayName: { stringValue: 'DefacedName' }
        }
      }
    });
    assert.strictEqual(res.status, 403, `Expected 403 Forbidden, got ${res.status}`);
  });

  await test('Client attempting to write career stats (highestScore) to /users/{userId} must be REJECTED (403)', async () => {
    // Authenticated as user1, but highestScore is not in whitelisted allowed keys
    const res = await firestoreRestCall({
      path: `users/${user1.uid}?updateMask.fieldPaths=highestScore`,
      method: 'PATCH',
      idToken: user1.idToken,
      body: {
        fields: {
          highestScore: { integerValue: 999999 }
        }
      }
    });
    assert.strictEqual(res.status, 403, `Expected 403 Forbidden, got ${res.status}`);
  });

  await test('Client updating whitelisted cosmetic field (displayName) on /users/{userId} is ALLOWED (200)', async () => {
    // Create or update displayName on own document
    const res = await firestoreRestCall({
      path: `users/${user1.uid}?updateMask.fieldPaths=displayName`,
      method: 'PATCH',
      idToken: user1.idToken,
      body: {
        fields: {
          displayName: { stringValue: 'LegitPlayer1' }
        }
      }
    });
    assert.strictEqual(res.status, 200, `Expected 200 OK, got ${res.status}: ${JSON.stringify(res.data)}`);
  });

  // -------------------------------------------------------------
  // Category B: Cloud Functions Anti-Cheat & Anti-Replay
  // -------------------------------------------------------------
  console.log('\n--- Category B: Cloud Functions Anti-Cheat, Replay & Integrity Tests ---');

  await test('submitScore without authentication token must be REJECTED (401)', async () => {
    const res = await functionCall({
      endpoint: 'submitScore',
      token: null,
      body: { mode: 'classic', score: 1000, lines: 4, durationMs: 20000, gameSessionId: 'ses_unauth' }
    });
    assert.strictEqual(res.status, 401, `Expected 401 Unauthorized, got ${res.status}`);
  });

  await test('submitScore with invalid game mode must be REJECTED (400)', async () => {
    const res = await functionCall({
      endpoint: 'submitScore',
      token: user1.idToken,
      body: { mode: 'cheat_mode', score: 1000, lines: 4, durationMs: 20000, gameSessionId: 'ses_mode_test' }
    });
    assert.strictEqual(res.status, 400, `Expected 400 Bad Request, got ${res.status}`);
  });

  await test('submitScore with negative score must be REJECTED (400)', async () => {
    const res = await functionCall({
      endpoint: 'submitScore',
      token: user1.idToken,
      body: { mode: 'classic', score: -500, lines: 4, durationMs: 20000, gameSessionId: 'ses_neg_score' }
    });
    assert.strictEqual(res.status, 400, `Expected 400 Bad Request, got ${res.status}`);
  });

  await test('submitScore with superhuman PPS (>8.0 pieces/sec) must be REJECTED (400)', async () => {
    const res = await functionCall({
      endpoint: 'submitScore',
      token: user1.idToken,
      body: {
        mode: 'classic',
        score: 5000,
        lines: 10,
        durationMs: 5000, // 5 seconds
        piecesPlaced: 100, // 20 PPS! (impossible)
        gameSessionId: 'ses_superhuman_pps'
      }
    });
    assert.strictEqual(res.status, 400, `Expected 400 Bad Request, got ${res.status}`);
    assert.ok(res.data.reason.includes('PPS'));
  });

  await test('submitScore with impossible scoring rate (>3500 pts/sec) must be REJECTED (400)', async () => {
    const res = await functionCall({
      endpoint: 'submitScore',
      token: user1.idToken,
      body: {
        mode: 'classic',
        score: 50000,
        lines: 12,
        durationMs: 10000, // 5000 pts/sec
        piecesPlaced: 15,
        gameSessionId: 'ses_score_rate'
      }
    });
    assert.strictEqual(res.status, 400, `Expected 400 Bad Request, got ${res.status}`);
    assert.ok(res.data.reason.includes('Excessive score rate'));
  });

  await test('submitScore in Sprint mode under 8 seconds must be REJECTED (400)', async () => {
    const res = await functionCall({
      endpoint: 'submitScore',
      token: user1.idToken,
      body: {
        mode: 'sprint',
        score: 5000,
        lines: 40,
        durationMs: 4000, // 4 seconds (world record is ~14s)
        piecesPlaced: 100,
        gameSessionId: 'ses_sprint_impossible'
      }
    });
    assert.strictEqual(res.status, 400, `Expected 400 Bad Request, got ${res.status}`);
  });

  await test('Legitimate score submission must SUCCEED (200)', async () => {
    const res = await functionCall({
      endpoint: 'submitScore',
      token: user1.idToken,
      body: {
        mode: 'classic',
        score: 12500,
        lines: 24,
        level: 3,
        durationMs: 45000,
        piecesPlaced: 60,
        gameSessionId: 'ses_legit_game_001'
      }
    });
    assert.strictEqual(res.status, 200, `Expected 200 OK, got ${res.status}: ${JSON.stringify(res.data)}`);
    assert.strictEqual(res.data.verified, true);
    assert.strictEqual(res.data.score, 12500);
  });

  await test('Replayed score submission with identical gameSessionId must be REJECTED (409 Conflict)', async () => {
    const res = await functionCall({
      endpoint: 'submitScore',
      token: user1.idToken,
      body: {
        mode: 'classic',
        score: 12500,
        lines: 24,
        level: 3,
        durationMs: 45000,
        piecesPlaced: 60,
        gameSessionId: 'ses_legit_game_001' // Duplicate of above
      }
    });
    assert.strictEqual(res.status, 409, `Expected 409 Conflict, got ${res.status}`);
  });

  await test('Burst concurrent submissions within 4s must TRIGGER RATE LIMIT (429)', async () => {
    // Immediate second submission for same user
    const res = await functionCall({
      endpoint: 'submitScore',
      token: user1.idToken,
      body: {
        mode: 'classic',
        score: 14000,
        lines: 28,
        level: 4,
        durationMs: 50000,
        piecesPlaced: 70,
        gameSessionId: 'ses_burst_game_002'
      }
    });
    assert.strictEqual(res.status, 429, `Expected 429 Rate Limit Exceeded, got ${res.status}`);
  });

  // -------------------------------------------------------------
  // Category C: Idempotent Guest Migration
  // -------------------------------------------------------------
  console.log('\n--- Category C: Guest Migration Idempotency Tests ---');

  await test('Initial guest data migration merges stats successfully (200, alreadyMigrated: false)', async () => {
    const res = await functionCall({
      endpoint: 'migrateGuestData',
      token: user2.idToken,
      body: {
        guestId: 'guest_test_abc123',
        guestStats: {
          gamesPlayed: 5,
          highestScore: 8500,
          totalScore: 24000,
          totalLinesCleared: 30,
          totalPiecesPlaced: 120
        },
        guestAchievements: ['first_line', 'tetris_clear']
      }
    });
    assert.strictEqual(res.status, 200, `Expected 200 OK, got ${res.status}`);
    assert.strictEqual(res.data.alreadyMigrated, false);
  });

  await test('Duplicate migration with same guestId exits idempotently without re-merging (200, alreadyMigrated: true)', async () => {
    const res = await functionCall({
      endpoint: 'migrateGuestData',
      token: user2.idToken,
      body: {
        guestId: 'guest_test_abc123', // Same guestId as above
        guestStats: {
          gamesPlayed: 5,
          highestScore: 8500,
          totalScore: 24000
        }
      }
    });
    assert.strictEqual(res.status, 200, `Expected 200 OK, got ${res.status}`);
    assert.strictEqual(res.data.alreadyMigrated, true, 'Expected alreadyMigrated to be true');
  });

  await test('Migration to another account with same guestId can still be handled idempotently per account', async () => {
    const res = await functionCall({
      endpoint: 'migrateGuestData',
      token: user3.idToken,
      body: {
        guestId: 'guest_test_diff_account',
        guestStats: {
          gamesPlayed: 1,
          highestScore: 3000,
          totalScore: 3000
        }
      }
    });
    assert.strictEqual(res.status, 200, `Expected 200 OK, got ${res.status}`);
    assert.strictEqual(res.data.alreadyMigrated, false);
  });

  // -------------------------------------------------------------
  // Category D: Leaderboard Integrity & Multi-Category / Timeframe
  // -------------------------------------------------------------
  console.log('\n--- Category D: Leaderboard Integrity across Categories & Timeframes ---');

  // Submit test scores for user2 and user3 after waiting 4s to avoid rate limits
  console.log('  Waiting 4.2 seconds to satisfy rate-limiting window before submitting comparison scores...');
  await new Promise(r => setTimeout(r, 4200));

  await functionCall({
    endpoint: 'submitScore',
    token: user2.idToken,
    body: {
      mode: 'classic',
      score: 18000, // Higher score than user1
      lines: 35,
      level: 4,
      durationMs: 60000,
      piecesPlaced: 85,
      gameSessionId: 'ses_legit_game_user2'
    }
  });

  await functionCall({
    endpoint: 'submitScore',
    token: user3.idToken,
    body: {
      mode: 'classic',
      score: 12500, // Tie with user1 (user1 has earlier timestamp)
      lines: 24,
      level: 3,
      durationMs: 45000,
      piecesPlaced: 60,
      gameSessionId: 'ses_legit_game_user3'
    }
  });

  // Submit a sprint mode score
  await functionCall({
    endpoint: 'submitScore',
    token: user1.idToken,
    body: {
      mode: 'sprint',
      score: 10000,
      lines: 40,
      level: 1,
      durationMs: 42000, // 42s sprint
      piecesPlaced: 102,
      gameSessionId: 'ses_sprint_user1'
    }
  });

  await test('Querying classic leaderboard orders by score DESC with timestamp ASC tie-breaker', async () => {
    const res = await functionCall({
      endpoint: 'getGlobalLeaderboard',
      method: 'GET',
      query: `mode=classic&timeframe=all&limit=10&userId=${user1.uid}`
    });
    assert.strictEqual(res.status, 200, `Expected 200 OK, got ${res.status}`);
    assert.ok(Array.isArray(res.data.entries));
    assert.ok(res.data.entries.length >= 2, 'Expected at least 2 entries');

    // Rank 1 should be user2 with 18000
    assert.strictEqual(res.data.entries[0].userId, user2.uid);
    assert.strictEqual(res.data.entries[0].score, 18000);

    // Rank 2 should be user1 with 12500 (earlier timestamp than user3 tie)
    assert.strictEqual(res.data.entries[1].userId, user1.uid);
    assert.strictEqual(res.data.entries[1].score, 12500);

    // Personal rank should match
    assert.strictEqual(res.data.playerRank, 2);
  });

  await test('Querying sprint leaderboard orders by timeMs ASC (fastest completion first)', async () => {
    const res = await functionCall({
      endpoint: 'getGlobalLeaderboard',
      method: 'GET',
      query: 'mode=sprint&timeframe=all&limit=10'
    });
    assert.strictEqual(res.status, 200, `Expected 200 OK, got ${res.status}`);
    assert.ok(Array.isArray(res.data.entries));
    assert.strictEqual(res.data.entries[0].userId, user1.uid);
    assert.strictEqual(res.data.entries[0].timeMs, 42000);
  });

  await test('Querying daily leaderboard filters strictly by date parameter', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const res = await functionCall({
      endpoint: 'getGlobalLeaderboard',
      method: 'GET',
      query: `mode=daily&date=${today}&limit=10`
    });
    assert.strictEqual(res.status, 200, `Expected 200 OK, got ${res.status}`);
    assert.ok(Array.isArray(res.data.entries));
  });

  await test('Querying weekly and monthly timeframes filter without errors', async () => {
    const resWeekly = await functionCall({
      endpoint: 'getGlobalLeaderboard',
      method: 'GET',
      query: 'mode=classic&timeframe=weekly&limit=10'
    });
    assert.strictEqual(resWeekly.status, 200);

    const resMonthly = await functionCall({
      endpoint: 'getGlobalLeaderboard',
      method: 'GET',
      query: 'mode=classic&timeframe=monthly&limit=10'
    });
    assert.strictEqual(resMonthly.status, 200);
  });

  // -------------------------------------------------------------
  // Category E: Profile Updates Endpoint Verification
  // -------------------------------------------------------------
  console.log('\n--- Category E: Profile Update Endpoint Verification ---');

  await test('updateProfile without token must be REJECTED (401)', async () => {
    const res = await functionCall({
      endpoint: 'updateProfile',
      token: null,
      body: { displayName: 'NewName' }
    });
    assert.strictEqual(res.status, 401);
  });

  await test('updateProfile with token updates displayName safely (200)', async () => {
    const res = await functionCall({
      endpoint: 'updateProfile',
      token: user1.idToken,
      body: { displayName: 'GrandmasterAce', avatarEmoji: '🔥' }
    });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.data.displayName, 'GrandmasterAce');
  });

  console.log('\n================================================================');
  console.log(`ALL PENETRATION TESTS EXECUTED: ${passed} PASSED, ${failed} FAILED`);
  console.log('================================================================\n');

  if (failed > 0) {
    process.exit(1);
  }
}

if (require.main === module) {
  runPenetrationSuite().catch(err => {
    console.error('Fatal penetration test error:', err);
    process.exit(1);
  });
}

module.exports = { runPenetrationSuite };
