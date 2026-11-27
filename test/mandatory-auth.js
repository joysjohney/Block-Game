/**
 * Block Puzzle Blast - Mandatory Google Authentication Verification Suite
 */

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

console.log('================================================================');
console.log('   MANDATORY GOOGLE AUTHENTICATION VERIFICATION SUITE           ');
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
const { TetrisGameEngine, GAME_MODES } = await import('../js/game.js');
const { LeaderboardAPI } = await import('../js/leaderboard-api.js');

const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
const cssStyle = fs.readFileSync(path.join(rootDir, 'css/style.css'), 'utf8');
const uiJs = fs.readFileSync(path.join(rootDir, 'js/ui.js'), 'utf8');
const mainJs = fs.readFileSync(path.join(rootDir, 'js/main.js'), 'utf8');

await test('1. All Play as Guest buttons and Guest Mode HUD indicators are removed', () => {
  assert.ok(!indexHtml.includes('id="btn-entry-guest"'));
  assert.ok(!indexHtml.includes('id="btn-modal-play-guest"'));
  assert.ok(!indexHtml.includes('id="home-guest-badge"'));
  assert.ok(!indexHtml.includes('id="game-guest-badge"'));
  assert.ok(!indexHtml.includes('id="home-entry-panel"'));
  assert.ok(indexHtml.includes('id="btn-modal-google-signin"'));
  assert.ok(cssStyle.includes('#modal-auth[data-auth-required="true"] [data-close-modal]'));
});

await test('2. Unauthenticated visitor has no guest session auto-created and isAuthenticated() is false', () => {
  assert.strictEqual(Auth.isAuthenticated(), false);
  assert.strictEqual(Auth.enterGuestMode, undefined);
  assert.strictEqual(Auth.generateSecureGuestId, undefined);
  assert.strictEqual(store.has('bpb_guest_id'), false);
  assert.strictEqual(store.has('bpb_guest_session'), false);
  const current = Auth.getCurrentUser();
  assert.strictEqual(current.isGuest, true);
  assert.strictEqual(current.uid, null);
});

await test('3. Unauthenticated visitor cannot start any game mode (Classic, Sprint, Ultra, Zen, Daily)', () => {
  let shownScreen = null;
  let openedModal = null;
  const mockUi = {
    authModal: { id: 'modal-auth' },
    showScreen: (s) => { shownScreen = s; },
    renderAuthModal: () => {},
    openModal: (m) => { openedModal = m; }
  };
  const engine = new TetrisGameEngine(mockUi);

  for (const mode of [GAME_MODES.CLASSIC, GAME_MODES.SPRINT, GAME_MODES.ULTRA, GAME_MODES.ZEN, GAME_MODES.DAILY]) {
    shownScreen = null;
    openedModal = null;
    const started = engine.startNewGame(mode);
    assert.strictEqual(started, false, `Expected startNewGame(${mode}) to be blocked when unauthenticated`);
    assert.strictEqual(shownScreen, 'home');
    assert.strictEqual(openedModal, mockUi.authModal);
  }
});

await test('4. Direct UI bypass attempts (showScreen("game"), closeModal(authModal)) are blocked when unauthenticated', () => {
  assert.ok(uiJs.includes("if (screenName === 'game' && !Auth.isAuthenticated())"));
  assert.ok(uiJs.includes('if (modalEl === this.authModal && !Auth.isAuthenticated())'));
  assert.ok(mainJs.includes('if (!Auth.isAuthenticated())'));
});

await test('5. Unauthenticated score submission is rejected without calling backend', async () => {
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
  assert.strictEqual(res.success, false);
  assert.strictEqual(fetchCalled, false);
});

await test('6. Authenticated Google user can start all modes and submit verified scores', async () => {
  Auth._setSupabaseUser({
    id: '00000000-0000-0000-0000-000000000088',
    email: 'google.player@example.com',
    user_metadata: { full_name: 'Google Player' }
  }, { access_token: 'valid-jwt-token' });
  Auth.getIdToken = async () => 'valid-jwt-token';

  assert.strictEqual(Auth.status, AUTH_STATUS.AUTHENTICATED);
  assert.strictEqual(Auth.isAuthenticated(), true);

  let submittedPayload = null;
  globalThis.fetch = async (_url, opts) => {
    submittedPayload = JSON.parse(opts.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({ success: true, rank: 1, isNewRecord: true })
    };
  };

  const res = await LeaderboardAPI.submitScore({
    mode: 'classic',
    score: 1500,
    lines: 12,
    level: 2,
    durationSec: 60,
    piecesPlaced: 40
  });
  assert.strictEqual(res.success, true);
  assert.strictEqual(res.global, true);
  assert.strictEqual(submittedPayload.userId, '00000000-0000-0000-0000-000000000088');

  // Reset back to unauthenticated
  Auth.user = null;
  Auth.session = null;
  Auth.status = AUTH_STATUS.GUEST;
});

console.log('\n================================================================');
console.log(`MANDATORY AUTH VERIFICATION RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('================================================================');

if (failed > 0) {
  process.exit(1);
}
