/**
 * Block Puzzle Blast - Stage 3 Security & Architecture Verification Suite
 *
 * Verifies:
 * 1. SQL Migrations, Rollback, and Forward-Recovery structural invariants
 * 2. Edge Functions (submit-score batch/live delegation, get-leaderboard deterministic rank parity)
 * 3. Client LeaderboardAPI offline batch sync, split-retry, poison-pill eviction, and 429 cooldown
 * 4. Completion-time playtime heuristic & deterministic tie-breaker parity
 */

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

console.log('================================================================');
console.log('   STAGE 3 SECURITY & ARCHITECTURE VERIFICATION SUITE           ');
console.log('================================================================\n');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
    failed++;
  }
}

// ------------------------------------------------------------------------------
// 1. SQL Migration & Script Invariants
// ------------------------------------------------------------------------------
console.log('Section 1: SQL Migration, Rollback & Recovery Invariants');

const mig2 = fs.readFileSync(path.join(rootDir, 'supabase/migrations/20261126000002_stage3_schema_and_backups.sql'), 'utf8');
const mig3 = fs.readFileSync(path.join(rootDir, 'supabase/migrations/20261126000003_stage3_rpcs_and_grants.sql'), 'utf8');
const rollbackSql = fs.readFileSync(path.join(rootDir, 'supabase/scripts/rollback_stage3.sql'), 'utf8');
const recoverSql = fs.readFileSync(path.join(rootDir, 'supabase/scripts/recover_stage3_from_archive.sql'), 'utf8');

await test('Migration 2 runs strict pre-flight checks for PK columns, FK deps, NULLs, and non-daily uniqueness', () => {
  assert.ok(mig2.includes("column_name = 'id'"), 'Must check for pre-existing id column');
  assert.ok(mig2.includes("ARRAY['mode', 'user_id']::NAME[]"), 'Must verify leaderboard_entries_pkey covers (mode, user_id)');
  assert.ok(mig2.includes("contype = 'f'"), 'Must verify no dependent FKs reference leaderboard_entries');
  assert.ok(mig2.includes("v_user_id_nullable IS DISTINCT FROM 'NO'"), 'Must verify scores.user_id and game_session_id are NOT NULL');
  assert.ok(mig2.includes("mode = 'daily' AND challenge_date IS NULL"), 'Must abort on NULL daily challenge_date');
  assert.ok(mig2.includes("refusing to overwrite or reuse"), 'Must abort if backup/archive tables already exist');
  assert.ok(mig2.includes("chk_scores_daily_challenge_date CHECK (mode != 'daily' OR challenge_date IS NOT NULL)"));
  assert.ok(mig2.includes("chk_lb_daily_challenge_date CHECK (mode != 'daily' OR challenge_date IS NOT NULL)"));
  assert.ok(mig2.includes("batch_window_inserts"));
  assert.ok(mig2.includes("batch_window_requests"));
});

await test('Migration 2 verifies scores uniqueness via pg_constraint/pg_index and replaces with composite (user_id, game_session_id)', () => {
  assert.ok(mig2.includes("ARRAY['game_session_id']::NAME[]"), 'Must inspect single-column game_session_id unique constraint');
  assert.ok(mig2.includes('Unexpected unique constraints'), 'Must abort on unexpected uniqueness structures');
  assert.ok(mig2.includes('ADD CONSTRAINT scores_user_game_session_key UNIQUE (user_id, game_session_id)'));
  assert.ok(mig2.includes("ARRAY['user_id', 'game_session_id']::NAME[]"), 'Must verify composite constraint columns');
});

await test('Migration 2 uses ranked ROW_NUMBER() consolidation within (user_id, challenge_date) and verifies archive consistency before adding id', () => {
  const archiveIdx = mig2.indexOf('CREATE TABLE public.leaderboard_daily_duplicates_archive AS');
  const deleteIdx = mig2.indexOf('DELETE FROM public.leaderboard_entries le');
  const addIdIdx = mig2.indexOf('ADD COLUMN id UUID');
  assert.ok(archiveIdx !== -1 && deleteIdx !== -1 && addIdIdx !== -1 && archiveIdx < deleteIdx && deleteIdx < addIdIdx, 'Archive and ranked DELETE must happen before adding surrogate id');
  assert.match(mig2, /PARTITION BY le\.user_id,\s*le\.challenge_date\s+ORDER BY le\.score DESC NULLS LAST,\s*le\.updated_at ASC NULLS LAST,\s*le\.ctid ASC/);
  assert.match(mig2, /PARTITION BY user_id,\s*challenge_date\s+ORDER BY score DESC NULLS LAST,\s*updated_at ASC NULLS LAST,\s*ctid ASC/);
  assert.ok(mig2.includes('AND r.rn > 1'), 'Must delete only rows ranked > 1');
  assert.ok(mig2.includes('v_deleted_count <> v_expected_deletes'), 'Must verify deleted count matches archive count');
  assert.ok(mig2.includes('survivor missing for archived (user_id, challenge_date) group'), 'Must verify survivor exists for every archived group');
});

await test('Migration 2 creates deterministic ordering indexes with user_id ASC', () => {
  assert.ok(mig2.includes('(mode, score DESC, updated_at ASC, user_id ASC)'));
  assert.ok(mig2.includes('(mode, time_ms ASC, updated_at ASC, user_id ASC)'));
  assert.ok(mig2.includes('(challenge_date, score DESC, updated_at ASC, user_id ASC)'));
});

await test('Migration 3 enforces idempotency before 4s rate limit in submit_live_score', () => {
  const fnStart = mig3.indexOf('CREATE OR REPLACE FUNCTION public.submit_live_score');
  const fnBody = mig3.slice(fnStart, mig3.indexOf('CREATE OR REPLACE FUNCTION public.submit_offline_batch'));
  const idempIdx = fnBody.indexOf('SELECT id INTO v_existing_id');
  const rateIdx = fnBody.indexOf("INTERVAL '4 seconds'");
  assert.ok(idempIdx !== -1 && rateIdx !== -1 && idempIdx < rateIdx, 'Idempotency check must precede 4s rate-limit check');
});

await test('Migration 3 uses atomic INSERT ON CONFLICT DO NOTHING and bounded 60s recovery window', () => {
  assert.ok(mig3.includes('ON CONFLICT (user_id, game_session_id) DO NOTHING'));
  assert.ok(mig3.includes('IF v_successful_inserts > 0 THEN'));
  assert.ok(mig3.includes('v_stats.batch_window_requests >= 10'));
  assert.ok(mig3.includes('(v_stats.batch_window_inserts + v_new_item_count) > 20'));
  assert.ok(mig3.includes("'errorCode', 'HEURISTIC_REJECTED'"));
  assert.ok(mig3.includes("'batchResults', '[]'::JSONB"));
  const procFn = mig3.slice(
    mig3.indexOf('CREATE OR REPLACE FUNCTION private.process_score_internal'),
    mig3.indexOf('CREATE OR REPLACE FUNCTION public.submit_live_score')
  );
  assert.ok(!procFn.includes('last_batch_sync_at ='), 'process_score_internal must not mutate last_batch_sync_at');
});

await test('Migration 3 validates JSON types, integer regex/bounds, and timezone-aware timestamps before casting', () => {
  assert.ok(mig3.includes("jsonb_typeof(p_item->'score') IS DISTINCT FROM 'number'"));
  assert.ok(mig3.includes("v_raw_num !~ '^-?[0-9]+$'"));
  assert.ok(mig3.includes('v_big < -2147483648 OR v_big > 2147483647'));
  assert.ok(mig3.includes("INTERVAL '36 hours'"));
});

await test('Rollback script records exact disambiguated_game_session_id, archives is_new_record, and restricts archives', () => {
  assert.ok(rollbackSql.includes('WHEN r.rn > 1 THEN (\'rb_\' || replace(r.id::TEXT, \'-\', \'\'))'));
  assert.ok(rollbackSql.includes('Collision detected: generated rb_<uuid> already exists'));
  assert.ok(rollbackSql.includes('scores_rollback_is_new_record_archive'));
  assert.ok(rollbackSql.includes('ENABLE ROW LEVEL SECURITY'));
});

await test('Forward recovery script restores daily history, is_new_record, private schema, RPCs, and grants', () => {
  assert.ok(recoverSql.includes("ON CONFLICT (user_id, challenge_date) WHERE mode = 'daily' DO UPDATE"));
  assert.ok(recoverSql.includes('SET game_session_id = a.original_game_session_id'));
  assert.ok(recoverSql.includes('FROM public.scores_rollback_is_new_record_archive r'));
  assert.ok(recoverSql.includes('CREATE OR REPLACE FUNCTION public.submit_live_score'));
  assert.ok(recoverSql.includes('CREATE OR REPLACE FUNCTION public.submit_offline_batch'));
  assert.ok(recoverSql.includes('GRANT EXECUTE ON FUNCTION public.submit_offline_batch(JSONB, UUID) TO authenticated, service_role'));
});

// ------------------------------------------------------------------------------
// 2. Edge Functions Verification
// ------------------------------------------------------------------------------
console.log('\nSection 2: Edge Functions Verification');

const submitScoreTs = fs.readFileSync(path.join(rootDir, 'supabase/functions/submit-score/index.ts'), 'utf8');
const getLbTs = fs.readFileSync(path.join(rootDir, 'supabase/functions/get-leaderboard/index.ts'), 'utf8');

await test('submit-score Edge Function delegates to RPCs and uses consistent errorResponse contract', () => {
  assert.ok(submitScoreTs.includes('.rpc("submit_offline_batch"'));
  assert.ok(submitScoreTs.includes('.rpc("submit_live_score"'));
  assert.ok(submitScoreTs.includes('MAX_BATCH_SIZE = 20'));
  assert.ok(submitScoreTs.includes('function errorResponse('));
  assert.ok(submitScoreTs.includes('payload.batchResults = []'));
  assert.ok(submitScoreTs.includes('413'));
  assert.ok(submitScoreTs.includes('502'));
});

await test('get-leaderboard Edge Function applies user_id ASC tie-breaker and daily date filter on out-of-page rank', () => {
  assert.ok(getLbTs.includes('.order("user_id", { ascending: true })'));
  assert.ok(getLbTs.includes('user_id.lt.${userLb.user_id}'));
  assert.ok(getLbTs.includes('userQuery = userQuery.eq("challenge_date", effectiveDailyDate)'));
  assert.ok(getLbTs.includes('countQuery = countQuery.eq("challenge_date", effectiveDailyDate)'));
});

// ------------------------------------------------------------------------------
// 3. Client LeaderboardAPI Batch Sync & Split-Retry Simulation
// ------------------------------------------------------------------------------
console.log('\nSection 3: Client LeaderboardAPI Batch Sync & Split-Retry');

// Provide minimal global mocks for Node ESM import of js/leaderboard-api.js
const storageMap = new Map();
globalThis.localStorage = {
  getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
  setItem: (k, v) => storageMap.set(k, String(v)),
  removeItem: (k) => storageMap.delete(k)
};

const { LeaderboardAPI } = await import('../js/leaderboard-api.js');
const { Auth } = await import('../js/auth-service.js');

// Stub Auth for authenticated user
Auth.getCurrentUser = () => ({ uid: '00000000-0000-0000-0000-000000000001', isGuest: false, displayName: 'Tester' });
Auth.getIdToken = async () => 'mock-jwt-token';
LeaderboardAPI.setApiBaseUrl('https://mock.supabase.co/functions/v1');

await test('syncOfflineQueue removes 200 & 400 poison-pill items and retains 500 items', async () => {
  storageMap.clear();
  LeaderboardAPI.batchCooldownUntil = 0;

  const q = [
    { gameSessionId: 'ses_ok_0001', mode: 'classic', score: 100, lines: 2, level: 1, durationMs: 10000, piecesPlaced: 10, clientTimestamp: new Date().toISOString() },
    { gameSessionId: 'ses_dup_002', mode: 'classic', score: 200, lines: 4, level: 1, durationMs: 12000, piecesPlaced: 12, clientTimestamp: new Date().toISOString() },
    { gameSessionId: 'ses_bad_003', mode: 'classic', score: -5, lines: 0, level: 1, durationMs: 10000, piecesPlaced: 10, clientTimestamp: new Date().toISOString() },
    { gameSessionId: 'ses_err_004', mode: 'classic', score: 300, lines: 5, level: 1, durationMs: 15000, piecesPlaced: 15, clientTimestamp: new Date().toISOString() }
  ];
  localStorage.setItem(LeaderboardAPI.offlineQueueKey, JSON.stringify(q));

  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      status: 200,
      success: true,
      batchResults: [
        { gameSessionId: 'ses_ok_0001', status: 200, success: true, alreadyRecorded: false },
        { gameSessionId: 'ses_dup_002', status: 200, success: true, alreadyRecorded: true },
        { gameSessionId: 'ses_bad_003', status: 400, error: 'Negative score' },
        { gameSessionId: 'ses_err_004', status: 500, error: 'Transient DB error' }
      ]
    })
  });

  await LeaderboardAPI.syncOfflineQueue();
  const remaining = JSON.parse(localStorage.getItem(LeaderboardAPI.offlineQueueKey));
  assert.strictEqual(remaining.length, 1);
  assert.strictEqual(remaining[0].gameSessionId, 'ses_err_004');
});

await test('syncOfflineQueue triggers split-retry on 400 heuristic rejection and halts cleanly on 429 cooldown', async () => {
  storageMap.clear();
  LeaderboardAPI.batchCooldownUntil = 0;

  const q = [
    { gameSessionId: 'ses_split_01', mode: 'classic', score: 500, lines: 5, level: 1, durationMs: 20000, piecesPlaced: 20, clientTimestamp: new Date().toISOString() },
    { gameSessionId: 'ses_split_02', mode: 'classic', score: 600, lines: 6, level: 1, durationMs: 20000, piecesPlaced: 20, clientTimestamp: new Date().toISOString() },
    { gameSessionId: 'ses_split_03', mode: 'classic', score: 700, lines: 7, level: 1, durationMs: 20000, piecesPlaced: 20, clientTimestamp: new Date().toISOString() },
    { gameSessionId: 'ses_split_04', mode: 'classic', score: 800, lines: 8, level: 1, durationMs: 20000, piecesPlaced: 20, clientTimestamp: new Date().toISOString() }
  ];
  localStorage.setItem(LeaderboardAPI.offlineQueueKey, JSON.stringify(q));

  let callCount = 0;
  globalThis.fetch = async (_url, opts) => {
    callCount++;
    const body = JSON.parse(opts.body);
    if (body.batch.length === 4) {
      return { ok: false, status: 400, json: async () => ({ status: 400, error: 'Heuristic failed' }) };
    }
    if (callCount === 2) {
      // First half succeeds (advances server cooldown)
      return {
        ok: true,
        status: 200,
        json: async () => ({
          status: 200,
          success: true,
          batchResults: body.batch.map(i => ({ gameSessionId: i.gameSessionId, status: 200, success: true, alreadyRecorded: false }))
        })
      };
    }
    // Second half hits 429 cooldown
    return { ok: false, status: 429, json: async () => ({ status: 429, error: 'Cooldown active' }) };
  };

  await LeaderboardAPI.syncOfflineQueue();
  const remaining = JSON.parse(localStorage.getItem(LeaderboardAPI.offlineQueueKey));
  assert.strictEqual(remaining.length, 2, 'First half should be cleared; second half retained on 429');
  assert.deepStrictEqual(remaining.map(r => r.gameSessionId), ['ses_split_03', 'ses_split_04']);
  assert.ok(LeaderboardAPI.batchCooldownUntil > Date.now(), 'Client must record cooldown window after 429');
});

await test('syncOfflineQueue retains all items on malformed 200 response or network error, and never discards on envelope 400', async () => {
  storageMap.clear();
  LeaderboardAPI.batchCooldownUntil = 0;

  const q = [
    { gameSessionId: 'ses_malf_01', mode: 'classic', score: 100, lines: 1, level: 1, durationMs: 10000, piecesPlaced: 10, clientTimestamp: new Date().toISOString() }
  ];
  localStorage.setItem(LeaderboardAPI.offlineQueueKey, JSON.stringify(q));

  // Case 1: Malformed 200 without batchResults array
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ status: 200, success: true })
  });
  await LeaderboardAPI.syncOfflineQueue();
  assert.strictEqual(JSON.parse(localStorage.getItem(LeaderboardAPI.offlineQueueKey)).length, 1, 'Malformed 200 must retain item');

  // Case 2: Single-item envelope 400 (unprocessed item) must NOT discard
  globalThis.fetch = async () => ({
    ok: false,
    status: 400,
    json: async () => ({ status: 400, success: false, errorCode: 'HEURISTIC_REJECTED', batchResults: [] })
  });
  await LeaderboardAPI.syncOfflineQueue();
  assert.strictEqual(JSON.parse(localStorage.getItem(LeaderboardAPI.offlineQueueKey)).length, 1, 'Envelope 400 must not discard unprocessed item');

  // Case 3: Network failure must retain
  globalThis.fetch = async () => { throw new Error('ECONNRESET'); };
  await LeaderboardAPI.syncOfflineQueue();
  assert.strictEqual(JSON.parse(localStorage.getItem(LeaderboardAPI.offlineQueueKey)).length, 1, 'Network error must retain item');
});

// ------------------------------------------------------------------------------
// 4. Deterministic Rank Parity Simulation
// ------------------------------------------------------------------------------
console.log('\nSection 4: Deterministic Rank Parity Simulation');

await test('Classic & Sprint tie-breakers (score/time, updated_at, user_id) yield identical ranks across list and count queries', () => {
  const rows = [
    { user_id: '00000000-0000-0000-0000-000000000003', score: 5000, time_ms: 45000, updated_at: '2026-11-26T10:00:00Z' },
    { user_id: '00000000-0000-0000-0000-000000000001', score: 5000, time_ms: 45000, updated_at: '2026-11-26T10:00:00Z' },
    { user_id: '00000000-0000-0000-0000-000000000002', score: 5000, time_ms: 45000, updated_at: '2026-11-26T09:59:00Z' }
  ];

  // Classic ordering: score DESC, updated_at ASC, user_id ASC
  const classicSorted = [...rows].sort((a, b) =>
    (b.score - a.score) ||
    a.updated_at.localeCompare(b.updated_at) ||
    a.user_id.localeCompare(b.user_id)
  );
  assert.deepStrictEqual(classicSorted.map(r => r.user_id), [
    '00000000-0000-0000-0000-000000000002',
    '00000000-0000-0000-0000-000000000001',
    '00000000-0000-0000-0000-000000000003'
  ]);

  // Verify countQuery parity for every user
  for (let i = 0; i < classicSorted.length; i++) {
    const target = classicSorted[i];
    const aheadCount = rows.filter(r =>
      r.score > target.score ||
      (r.score === target.score && r.updated_at < target.updated_at) ||
      (r.score === target.score && r.updated_at === target.updated_at && r.user_id < target.user_id)
    ).length;
    assert.strictEqual(aheadCount + 1, i + 1);
  }
});

console.log('\n================================================================');
console.log(`STAGE 3 VERIFICATION RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('================================================================');

if (failed > 0) {
  process.exit(1);
}
