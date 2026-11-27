/**
 * Block Puzzle Blast - Guest Player Access & Security Verification Suite
 */

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

console.log('================================================================');
console.log('   GUEST PLAYER ACCESS & SECURITY VERIFICATION SUITE            ');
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

// Mock localStorage before importing services
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear()
};

const { Auth, AUTH_STATUS } = await import('../js/auth-service.js');
const { LeaderboardAPI } = await import('../js/leaderboard-api.js');
const { ProfileEngine } = await import('../js/profile-service.js');

const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
const mainJs = fs.readFileSync(path.join(rootDir, 'js/main.js'), 'utf8');

await test('1. Initial UI provides both Continue with Google and Play as Guest entry options & indicators', () => {
  assert.ok(indexHtml.includes('id="btn-entry-google"'));
  assert.ok(indexHtml.includes('id="btn-entry-guest"'));
  assert.ok(indexHtml.includes('id="btn-modal-google-signin"'));
  assert.ok(indexHtml.includes('id="btn-modal-play-guest"'));
  assert.ok(indexHtml.includes('id="home-guest-badge"'));
  assert.ok(indexHtml.includes('id="game-guest-badge"'));
});

await test('2. Guest can enter without Google authentication and access all game modes', () => {
  const res = Auth.enterGuestMode();
  assert.strictEqual(res.success, true);
  assert.strictEqual(res.isGuest, true);
  assert.strictEqual(Auth.isGuestSessionAccepted(), true);
  assert.strictEqual(Auth.isAuthenticated(), false);

  for (const mode of ['classic', 'sprint', 'ultra', 'zen', 'daily']) {
    assert.ok(indexHtml.includes(`data-mode="${mode}"`), `Missing mode card for ${mode}`);
  }
});

await test('3. Guest ID is cryptographically generated and persists across simulated page refresh', () => {
  const firstId = Auth.guestId;
  assert.match(firstId, /^guest_[0-9a-f]{32}$/);
  const reloaded = Auth.loadOrCreateGuestSession();
  assert.strictEqual(reloaded.guestId, firstId);
  assert.strictEqual(reloaded.guestAccepted, true);
});

await test('4. Expired or malformed guest session is gracefully regenerated without crashing', () => {
  const oldId = Auth.guestId;
  localStorage.setItem('bpb_guest_session', JSON.stringify({
    guestId: oldId,
    createdAt: 1000,
    expiresAt: Date.now() - 1000,
    guestAccepted: true
  }));
  const refreshed = Auth.loadOrCreateGuestSession();
  assert.notStrictEqual(refreshed.guestId, oldId);
  assert.match(refreshed.guestId, /^guest_[0-9a-f]{32}$/);

  localStorage.setItem('bpb_guest_id', 'bad_id');
  localStorage.setItem('bpb_guest_session', '{not-json');
  const recovered = Auth.loadOrCreateGuestSession();
  assert.match(recovered.guestId, /^guest_[0-9a-f]{32}$/);
});

await test('5 & 6. Google OAuth and authenticated user state continue working without guest confusion', () => {
  Auth._setSupabaseUser({
    id: '00000000-0000-0000-0000-000000000099',
    email: 'player@example.com',
    user_metadata: { full_name: 'Google Player' }
  }, { access_token: 'jwt-123' });

  assert.strictEqual(Auth.status, AUTH_STATUS.AUTHENTICATED);
  assert.strictEqual(Auth.isAuthenticated(), true);
  const current = Auth.getCurrentUser();
  assert.strictEqual(current.isGuest, false);
  assert.strictEqual(current.uid, '00000000-0000-0000-0000-000000000099');

  // Reset back to guest
  Auth.user = null;
  Auth.session = null;
  Auth.status = AUTH_STATUS.GUEST;
  assert.strictEqual(Auth.getCurrentUser().isGuest, true);
});

await test('7 & 8. Guest scores stay local-only and never invoke submit-score or protected tables', async () => {
  store.clear();
  Auth.loadOrCreateGuestId();
  Auth.enterGuestMode();
  LeaderboardAPI.setApiBaseUrl('https://mock.supabase.co/functions/v1');

  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    return { ok: true, status: 200, json: async () => ({}) };
  };

  const res = await LeaderboardAPI.submitScore({
    mode: 'classic',
    score: 1200,
    lines: 10,
    level: 2,
    durationSec: 45,
    piecesPlaced: 30
  });
  assert.strictEqual(res.success, true);
  assert.strictEqual(res.global, false);
  assert.strictEqual(fetchCalled, false, 'Guest score submission must never call backend Edge Functions');

  await LeaderboardAPI.syncOfflineQueue();
  assert.strictEqual(fetchCalled, false, 'Guest syncOfflineQueue must not call backend Edge Functions');
});

await test('9. Guest-to-Google migration is wired on auth state change and prevents duplicate migration', async () => {
  assert.ok(mainJs.includes('ProfileEngine.migrateGuestToGoogleAccount(user)'));
  assert.ok(mainJs.includes('LeaderboardAPI.syncOfflineQueue()'));

  store.clear();
  const uid = '00000000-0000-0000-0000-000000000077';
  let migrateCalls = 0;
  Auth.getIdToken = async () => 'jwt-abc';
  globalThis.fetch = async () => {
    migrateCalls++;
    return { ok: true, status: 200, json: async () => ({ success: true, message: 'Merged' }) };
  };

  await ProfileEngine.migrateGuestToGoogleAccount({ uid, isGuest: false, displayName: 'Test' });
  await ProfileEngine.migrateGuestToGoogleAccount({ uid, isGuest: false, displayName: 'Test' });
  assert.strictEqual(migrateCalls, 1, 'Second migration call for same user must exit idempotently');
});

console.log('\n================================================================');
console.log(`GUEST ACCESS VERIFICATION RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('================================================================');

if (failed > 0) {
  process.exit(1);
}
