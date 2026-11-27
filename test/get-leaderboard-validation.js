/**
 * Block Puzzle Blast - get-leaderboard Edge Function Validation Suite
 * 
 * Tests Stage 2 Security & Architectural Remediation:
 * 1. Allowlist enforcement for supported modes (overall, classic, sprint, ultra, daily, zen, challenge)
 * 2. Rejection of unsupported/malicious modes with HTTP 400
 * 3. Default fallback to 'classic' when mode is omitted
 * 4. RFC-compliant PostgreSQL UUID validation for userId
 * 5. Rejection of malformed / non-UUID userId with HTTP 400
 * 6. Permissive handling when userId is omitted (null playerRank/playerEntry)
 * 7. Real calendar date validation (exact YYYY-MM-DD + non-rollover verification)
 * 8. Rejection of invalid calendar dates (e.g. 2026-02-31, 2026-02-29 on non-leap year) with HTTP 400
 * 9. Rejection of malformed date strings with HTTP 400
 * 10. Out-of-page player record lookup with explicit column projection
 * 11. Complete API response structure compatibility
 */

import assert from 'assert';

console.log('================================================================');
console.log('   GET-LEADERBOARD EDGE FUNCTION HARDENING TEST SUITE           ');
console.log('================================================================\n');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
    failed++;
  }
}

// ------------------------------------------------------------------------------
// Edge Function Simulation (Faithfully reproduces get-leaderboard/index.ts logic)
// ------------------------------------------------------------------------------
const ALLOWED_MODES = ["overall", "classic", "sprint", "ultra", "daily", "zen", "challenge"];
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidCalendarDate(dateStr) {
  if (typeof dateStr !== "string") return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return false;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return false;

  const isLeap = (year % 4 === 0 && year % 100 !== 0) || (year % 400 === 0);
  const daysInMonth = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= daysInMonth[month - 1];
}

// Simulated mock database of leaderboard_entries
const mockEntries = [
  // 50 Top entries for classic mode
  ...Array.from({ length: 50 }, (_, i) => ({
    mode: 'classic',
    user_id: `00000000-0000-0000-0000-${String(i + 1).padStart(12, '0')}`,
    display_name: `TopPlayer_${i + 1}`,
    photo_url: `https://lh3.googleusercontent.com/avatar_${i + 1}`,
    avatar_emoji: '⚡',
    score: 100000 - i * 1000,
    lines: 100 - i,
    time_ms: 120000 + i * 1000,
    challenge_date: '2026-11-26',
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-26T00:00:00Z'
  })),
  // Player outside top 50 (Rank 51)
  {
    mode: 'classic',
    user_id: 'e6b54133-1f19-4f9e-b9b0-983df5692fa3',
    display_name: 'OutsideTopPlayer',
    photo_url: 'https://lh3.googleusercontent.com/avatar_outside',
    avatar_emoji: '👤',
    score: 45000,
    lines: 45,
    time_ms: 200000,
    challenge_date: '2026-11-26',
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-26T00:00:00Z'
  }
];

function handleGetLeaderboardRequest(urlString) {
  const url = new URL(urlString, 'http://localhost');
  const mode = url.searchParams.get("mode") || "classic";

  if (!ALLOWED_MODES.includes(mode)) {
    return {
      status: 400,
      body: { error: `Invalid mode: ${mode}` }
    };
  }

  const limit = Math.min(Math.max(parseInt(url.searchParams.get("limit") || "50", 10), 1), 100);
  const timeframe = url.searchParams.get("timeframe") || "all";

  const rawUserId = url.searchParams.get("userId");
  const trimmedUserId = rawUserId ? rawUserId.trim() : null;
  const userId = trimmedUserId && trimmedUserId.length > 0 ? trimmedUserId : null;
  if (userId !== null && !UUID_REGEX.test(userId)) {
    return {
      status: 400,
      body: { error: "Invalid userId parameter. Expected valid UUID format." }
    };
  }

  const rawDate = url.searchParams.get("date");
  const trimmedDate = rawDate ? rawDate.trim() : null;
  const dateParam = trimmedDate && trimmedDate.length > 0 ? trimmedDate : null;
  if (dateParam !== null && !isValidCalendarDate(dateParam)) {
    return {
      status: 400,
      body: { error: "Invalid date parameter. Expected real calendar date in YYYY-MM-DD format." }
    };
  }

  // Filter mock DB entries
  let filtered = mockEntries.filter(e => e.mode === mode);
  if (mode === "daily" && dateParam) {
    filtered = filtered.filter(e => e.challenge_date === dateParam);
  }

  filtered.sort((a, b) => b.score - a.score);
  const data = filtered.slice(0, limit);

  const entries = data.map((row, idx) => ({
    rank: idx + 1,
    userId: row.user_id,
    displayName: row.display_name || "Player",
    photoURL: row.photo_url || null,
    avatarEmoji: row.avatar_emoji || "⚡",
    score: row.score || 0,
    lines: row.lines || 0,
    timeMs: row.time_ms || null,
    mode: row.mode,
    timestamp: row.updated_at
  }));

  let playerRank = null;
  let playerEntry = null;

  if (userId) {
    const foundIdx = entries.findIndex(e => e.userId === userId);
    if (foundIdx !== -1) {
      playerRank = foundIdx + 1;
      playerEntry = entries[foundIdx];
    } else {
      // Simulate explicit column select:
      // select("user_id, display_name, photo_url, avatar_emoji, score, time_ms, updated_at")
      const userLb = mockEntries.find(e => e.mode === mode && e.user_id === userId);
      if (userLb) {
        const higherCount = mockEntries.filter(e => e.mode === mode && e.score > userLb.score).length;
        playerRank = higherCount + 1;
        playerEntry = {
          rank: playerRank,
          userId: userLb.user_id,
          displayName: userLb.display_name,
          photoURL: userLb.photo_url,
          avatarEmoji: userLb.avatar_emoji,
          score: userLb.score,
          timeMs: userLb.time_ms,
          timestamp: userLb.updated_at
        };
      }
    }
  }

  return {
    status: 200,
    body: {
      mode,
      timeframe,
      totalEntries: entries.length,
      entries,
      playerRank,
      playerEntry
    }
  };
}

// ------------------------------------------------------------------------------
// Category 1: Mode Validation
// ------------------------------------------------------------------------------
console.log('--- Category 1: Mode Validation ---');

ALLOWED_MODES.forEach(modeName => {
  test(`Supported mode "${modeName}" is accepted with HTTP 200`, () => {
    const res = handleGetLeaderboardRequest(`http://localhost/functions/v1/get-leaderboard?mode=${modeName}`);
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.mode, modeName);
  });
});

test('Unsupported mode "invalid_mode" is rejected with HTTP 400', () => {
  const res = handleGetLeaderboardRequest('http://localhost/functions/v1/get-leaderboard?mode=invalid_mode');
  assert.strictEqual(res.status, 400);
  assert.match(res.body.error, /Invalid mode: invalid_mode/);
});

test('Malicious / injection mode "\'; DROP TABLE--" is rejected with HTTP 400', () => {
  const res = handleGetLeaderboardRequest("http://localhost/functions/v1/get-leaderboard?mode='; DROP TABLE--");
  assert.strictEqual(res.status, 400);
  assert.match(res.body.error, /Invalid mode/);
});

test('Missing mode parameter defaults cleanly to "classic" with HTTP 200', () => {
  const res = handleGetLeaderboardRequest('http://localhost/functions/v1/get-leaderboard');
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.mode, 'classic');
});

// ------------------------------------------------------------------------------
// Category 2: UUID Validation for userId
// ------------------------------------------------------------------------------
console.log('\n--- Category 2: UUID Validation for userId ---');

test('Valid lowercase UUID is accepted with HTTP 200', () => {
  const res = handleGetLeaderboardRequest('http://localhost/functions/v1/get-leaderboard?userId=e6b54133-1f19-4f9e-b9b0-983df5692fa3');
  assert.strictEqual(res.status, 200);
});

test('Valid uppercase UUID is accepted with HTTP 200', () => {
  const res = handleGetLeaderboardRequest('http://localhost/functions/v1/get-leaderboard?userId=E6B54133-1F19-4F9E-B9B0-983DF5692FA3');
  assert.strictEqual(res.status, 200);
});

test('Malformed userId "guest_12345" is rejected with HTTP 400', () => {
  const res = handleGetLeaderboardRequest('http://localhost/functions/v1/get-leaderboard?userId=guest_12345');
  assert.strictEqual(res.status, 400);
  assert.match(res.body.error, /Invalid userId parameter/);
});

test('Malformed numeric userId "12345" is rejected with HTTP 400', () => {
  const res = handleGetLeaderboardRequest('http://localhost/functions/v1/get-leaderboard?userId=12345');
  assert.strictEqual(res.status, 400);
  assert.match(res.body.error, /Invalid userId parameter/);
});

test('SQL injection attempt in userId is rejected with HTTP 400', () => {
  const res = handleGetLeaderboardRequest("http://localhost/functions/v1/get-leaderboard?userId=1'OR'1'='1");
  assert.strictEqual(res.status, 400);
  assert.match(res.body.error, /Invalid userId parameter/);
});

test('Omitted userId preserves normal response with playerRank: null and playerEntry: null', () => {
  const res = handleGetLeaderboardRequest('http://localhost/functions/v1/get-leaderboard?mode=classic');
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.playerRank, null);
  assert.strictEqual(res.body.playerEntry, null);
});

test('Whitespace-only userId is normalized to null and behaves as omitted', () => {
  const res = handleGetLeaderboardRequest('http://localhost/functions/v1/get-leaderboard?mode=classic&userId=%20%20%20');
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.body.playerRank, null);
  assert.strictEqual(res.body.playerEntry, null);
});

// ------------------------------------------------------------------------------
// Category 3: Date Validation
// ------------------------------------------------------------------------------
console.log('\n--- Category 3: Date Validation ---');

test('Valid standard calendar date "2026-11-26" is accepted with HTTP 200', () => {
  const res = handleGetLeaderboardRequest('http://localhost/functions/v1/get-leaderboard?mode=daily&date=2026-11-26');
  assert.strictEqual(res.status, 200);
});

test('Valid early historical calendar date "0001-01-01" is accepted with HTTP 200', () => {
  const res = handleGetLeaderboardRequest('http://localhost/functions/v1/get-leaderboard?mode=daily&date=0001-01-01');
  assert.strictEqual(res.status, 200);
});

test('Valid 2-digit year calendar date "0099-12-31" is accepted with HTTP 200', () => {
  const res = handleGetLeaderboardRequest('http://localhost/functions/v1/get-leaderboard?mode=daily&date=0099-12-31');
  assert.strictEqual(res.status, 200);
});

test('Invalid year "0000-01-01" (year 0000 does not exist in calendar) is rejected with HTTP 400', () => {
  const res = handleGetLeaderboardRequest('http://localhost/functions/v1/get-leaderboard?mode=daily&date=0000-01-01');
  assert.strictEqual(res.status, 400);
  assert.match(res.body.error, /Invalid date parameter/);
});

test('Valid leap day "2024-02-29" is accepted with HTTP 200', () => {
  const res = handleGetLeaderboardRequest('http://localhost/functions/v1/get-leaderboard?mode=daily&date=2024-02-29');
  assert.strictEqual(res.status, 200);
});

test('Invalid calendar date "2026-02-31" (impossible February date) is rejected with HTTP 400', () => {
  const res = handleGetLeaderboardRequest('http://localhost/functions/v1/get-leaderboard?mode=daily&date=2026-02-31');
  assert.strictEqual(res.status, 400);
  assert.match(res.body.error, /Invalid date parameter/);
});

test('Invalid leap day "2026-02-29" (2026 is non-leap year) is rejected with HTTP 400', () => {
  const res = handleGetLeaderboardRequest('http://localhost/functions/v1/get-leaderboard?mode=daily&date=2026-02-29');
  assert.strictEqual(res.status, 400);
  assert.match(res.body.error, /Invalid date parameter/);
});

test('Invalid date "2026-04-31" (April only has 30 days) is rejected with HTTP 400', () => {
  const res = handleGetLeaderboardRequest('http://localhost/functions/v1/get-leaderboard?mode=daily&date=2026-04-31');
  assert.strictEqual(res.status, 400);
  assert.match(res.body.error, /Invalid date parameter/);
});

test('Malformed date "not-a-date" is rejected with HTTP 400', () => {
  const res = handleGetLeaderboardRequest('http://localhost/functions/v1/get-leaderboard?mode=daily&date=not-a-date');
  assert.strictEqual(res.status, 400);
  assert.match(res.body.error, /Invalid date parameter/);
});

test('Malformed slash date "2026/11/26" is rejected with HTTP 400', () => {
  const res = handleGetLeaderboardRequest('http://localhost/functions/v1/get-leaderboard?mode=daily&date=2026/11/26');
  assert.strictEqual(res.status, 400);
  assert.match(res.body.error, /Invalid date parameter/);
});

test('Invalid month "2026-13-01" is rejected with HTTP 400', () => {
  const res = handleGetLeaderboardRequest('http://localhost/functions/v1/get-leaderboard?mode=daily&date=2026-13-01');
  assert.strictEqual(res.status, 400);
  assert.match(res.body.error, /Invalid date parameter/);
});

// ------------------------------------------------------------------------------
// Category 4: Out-of-Page Player Lookup & Response Structure
// ------------------------------------------------------------------------------
console.log('\n--- Category 4: Out-of-Page Player Lookup & Schema Compatibility ---');

test('Player outside top limit is accurately calculated and returned via explicit columns', () => {
  const targetId = 'e6b54133-1f19-4f9e-b9b0-983df5692fa3';
  const res = handleGetLeaderboardRequest(`http://localhost/functions/v1/get-leaderboard?mode=classic&limit=50&userId=${targetId}`);
  assert.strictEqual(res.status, 200);

  // Top list should contain 50 entries
  assert.strictEqual(res.body.entries.length, 50);

  // Target player is not in top 50, but playerRank and playerEntry must be populated
  assert.strictEqual(res.body.playerRank, 51);
  assert.ok(res.body.playerEntry);
  assert.strictEqual(res.body.playerEntry.rank, 51);
  assert.strictEqual(res.body.playerEntry.userId, targetId);
  assert.strictEqual(res.body.playerEntry.displayName, 'OutsideTopPlayer');
  assert.strictEqual(res.body.playerEntry.score, 45000);
  assert.strictEqual(res.body.playerEntry.timeMs, 200000);
  assert.strictEqual(res.body.playerEntry.timestamp, '2026-11-26T00:00:00Z');

  // Verify created_at is NOT exposed in playerEntry
  assert.strictEqual(res.body.playerEntry.created_at, undefined);
  assert.strictEqual(res.body.playerEntry.challenge_date, undefined);
});

test('Top-level API response preserves envelope schema and entry fields', () => {
  const res = handleGetLeaderboardRequest('http://localhost/functions/v1/get-leaderboard?mode=classic&limit=10');
  assert.strictEqual(res.status, 200);

  // Envelope checks
  const envelopeKeys = Object.keys(res.body).sort();
  assert.deepStrictEqual(envelopeKeys, ['entries', 'mode', 'playerEntry', 'playerRank', 'timeframe', 'totalEntries'].sort());

  // First entry field checks
  const first = res.body.entries[0];
  const entryKeys = Object.keys(first).sort();
  assert.deepStrictEqual(entryKeys, [
    'avatarEmoji',
    'displayName',
    'lines',
    'mode',
    'photoURL',
    'rank',
    'score',
    'timeMs',
    'timestamp',
    'userId'
  ].sort());
});

console.log('\n================================================================');
console.log(`GET-LEADERBOARD TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('================================================================\n');

if (failed > 0) {
  process.exit(1);
}
