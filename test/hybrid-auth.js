/**
 * Block Puzzle Blast - Hybrid Guest & Registered Player Mode Verification Suite
 */

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

console.log('================================================================');
console.log('   HYBRID GUEST & REGISTERED MODE VERIFICATION SUITE            ');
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
const { Storage } = await import('../js/storage.js');

const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
const uiJs = fs.readFileSync(path.join(rootDir, 'js/ui.js'), 'utf8');

await test('1. Home screen displays exactly ONE PLAY button and Choose How to Play modal has two options', () => {
  const homeSection = indexHtml.slice(
    indexHtml.indexOf('<section id="home-screen"'),
    indexHtml.indexOf('</section>', indexHtml.indexOf('<section id="home-screen"'))
  );
  const playButtons = homeSection.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) || [];
  const playLabeledButtons = playButtons.filter(b => /^(?:QUICK\s+)?PLAY$/i.test(b.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()));
  assert.strictEqual(playLabeledButtons.length, 1, `Expected exactly 1 PLAY button on home screen, found ${playLabeledButtons.length}`);
  assert.ok(!homeSection.includes('id="btn-quick-daily"'), 'Duplicate Daily PLAY button must be removed from home screen');
  assert.ok(!indexHtml.includes('id="home-entry-panel"'), 'Home screen must not show inline guest/google entry panel');
  assert.ok(!indexHtml.includes('id="btn-header-auth"'), 'Home screen must not show separate header sign-in button');
  assert.ok(indexHtml.includes('id="btn-home-play"'));
  assert.ok(indexHtml.includes('id="modal-play-choice"'));
  assert.ok(indexHtml.includes('Choose How to Play'));
  assert.ok(indexHtml.includes('id="btn-choice-guest"'));
  assert.ok(indexHtml.includes('Play as Guest'));
  assert.ok(indexHtml.includes('Play without signing in.'));
  assert.ok(indexHtml.includes('id="btn-choice-google"'));
  assert.ok(indexHtml.includes('Sign in with Google'));
  assert.ok(indexHtml.includes('Access your account, global leaderboard and cloud scores.'));
  const choiceSection = indexHtml.slice(
    indexHtml.indexOf('<div id="modal-play-choice"'),
    indexHtml.indexOf('<div id="modal-auth"')
  );
  assert.ok(!choiceSection.includes('Continue with Google'), 'Entry selection modal must not contain "Continue with Google"');
  assert.ok(indexHtml.includes('id="home-guest-badge"'));
  assert.ok(indexHtml.includes('id="game-guest-badge"'));
  assert.ok(uiJs.includes('homeProfileBtn.style.display = isAuthenticatedRegistered'), 'Profile button must only be visible for registered Google players');
  assert.ok(uiJs.includes('if (!Auth.isAuthenticated() || user.isGuest)'), 'renderProfile and profile click handler must block guest access');
});

await test('2 & 3. Guest can enter without Google auth and all game modes are accessible', () => {
  const res = Auth.enterGuestMode();
  assert.strictEqual(res.success, true);
  assert.strictEqual(res.isGuest, true);
  assert.strictEqual(Auth.isAuthenticated(), false);

  for (const mode of ['classic', 'sprint', 'ultra', 'zen', 'daily']) {
    assert.ok(indexHtml.includes(`data-mode="${mode}"`), `Missing mode card for ${mode}`);
  }
});

await test('4. Guest sessions persist across simulated page refresh', () => {
  const firstId = Auth.guestId;
  assert.match(firstId, /^guest_[0-9a-f]{32}$/);
  const reloaded = Auth.loadOrCreateGuestSession();
  assert.strictEqual(reloaded.guestId, firstId);
  assert.strictEqual(reloaded.guestAccepted, true);
});

await test('5 & 6. Guest scores stay local-only and guest can view local statistics', async () => {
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
  assert.strictEqual(fetchCalled, false, 'Guest score must not call Supabase');

  const localLb = Storage.getLeaderboard('classic');
  assert.ok(localLb.some(e => e.score === 1200), 'Expected guest score 1200 in local classic leaderboard');

  const profile = await ProfileEngine.getFullProfile();
  assert.strictEqual(profile.isGuest, true);

  await LeaderboardAPI.syncOfflineQueue();
  assert.strictEqual(fetchCalled, false, 'Guest syncOfflineQueue must not call Supabase');
});

await test('7 & 8. Guest clicking global leaderboard is prompted to sign in without silent OAuth redirect', () => {
  assert.ok(uiJs.includes("if (scope === 'global' && !Auth.isAuthenticated())"));
  assert.ok(uiJs.includes('this.openModal(this.authModal)'));
  assert.ok(uiJs.includes("this.activeLeaderboardScope = 'local'"));
});

await test('9 & 10. Authenticated Google user unlocks global leaderboard and verified score submission', async () => {
  Auth._setSupabaseUser({
    id: '00000000-0000-0000-0000-000000000088',
    email: 'google.player@example.com',
    user_metadata: { full_name: 'Google Player' }
  }, { access_token: 'valid-jwt-token' });
  Auth.getIdToken = async () => 'valid-jwt-token';
  LeaderboardAPI.lastSubmissionTime = 0;

  assert.strictEqual(Auth.isAuthenticated(), true);

  let calledUrl = null;
  globalThis.fetch = async (url) => {
    calledUrl = url;
    return {
      ok: true,
      status: 200,
      json: async () => ({ success: true, rank: 1, isNewRecord: true })
    };
  };

  const res = await LeaderboardAPI.submitScore({
    mode: 'classic',
    score: 2500,
    lines: 20,
    level: 3,
    durationSec: 80,
    piecesPlaced: 60
  });
  assert.strictEqual(res.success, true);
  assert.strictEqual(res.global, true);
  assert.ok(calledUrl.includes('submit-score'));

  Auth.user = null;
  Auth.session = null;
  Auth.status = AUTH_STATUS.GUEST;
});

await test('11. Guest-to-Google migration preserves local data on failure and is idempotent on success', async () => {
  store.clear();
  const uid = '00000000-0000-0000-0000-000000000077';
  Auth.getIdToken = async () => 'jwt-abc';

  // Failed migration must NOT mark bpb_migrated_<uid>
  globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({ error: 'Server error' }) });
  await ProfileEngine.migrateGuestToGoogleAccount({ uid, isGuest: false, displayName: 'Test' });
  assert.strictEqual(store.has(`bpb_migrated_${uid}`), false);

  // Successful migration marks bpb_migrated_<uid> and prevents duplicate calls
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return { ok: true, status: 200, json: async () => ({ success: true, message: 'Merged' }) };
  };
  await ProfileEngine.migrateGuestToGoogleAccount({ uid, isGuest: false, displayName: 'Test' });
  await ProfileEngine.migrateGuestToGoogleAccount({ uid, isGuest: false, displayName: 'Test' });
  assert.strictEqual(calls, 1);
  assert.strictEqual(store.get(`bpb_migrated_${uid}`), 'true');
});

await test('12. Returning Home closes Choose How to Play modal, preserves session & adapts Google choice for signed-in users', () => {
  const mainJs = fs.readFileSync(path.join(rootDir, 'js/main.js'), 'utf8');
  assert.ok(mainJs.includes('ui.openModal(ui.playChoiceModal)'), 'Clicking PLAY must open Choose How to Play modal');
  assert.ok(uiJs.includes('this.closeModal(this.playChoiceModal)'), 'showScreen("home") must close Choose How to Play modal');
  assert.ok(uiJs.includes('Continue as ${firstName} (Google)'), 'Google choice must adapt for already-authenticated users');
  assert.ok(mainJs.includes("ui.showScreen('home')"), 'exitToHome must route through showScreen("home")');

  // Verify returning Home does not rotate guestId or clear local scores
  Auth.user = null;
  Auth.session = null;
  Auth.status = AUTH_STATUS.GUEST;
  const gidBefore = Auth.loadOrCreateGuestId();
  Storage.addLeaderboardEntry('classic', { playerName: 'Guest', score: 3333, timeMs: 10000, lines: 5 });
  const reloaded = Auth.loadOrCreateGuestSession();
  assert.strictEqual(reloaded.guestId, gidBefore);
  assert.ok(Storage.getLeaderboard('classic').some(e => e.score === 3333));
});

console.log('\n================================================================');
console.log(`HYBRID AUTH VERIFICATION RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('================================================================');

if (failed > 0) {
  process.exit(1);
}
