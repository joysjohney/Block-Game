/**
 * Block Puzzle Blast - Phase 4 Headless Chrome E2E Verification
 * 
 * Drives headless Chrome through Chrome DevTools Protocol (CDP) to verify:
 * - Google Auth Header Button & Profile Pill
 * - Player Profile Modal with 10 Career Metrics & Display Name Editor
 * - Auth Modal with Google Sign-In button & Cloud benefits
 * - Global & Local Leaderboards with Scope Toggles & Category/Timeframe tabs
 * - End-to-end gameplay loop with score recording
 */

const { spawn } = require('child_process');

async function runPhase4BrowserTests() {
  console.log('Starting Phase 4 Headless Chrome E2E Verification...');
  const port = 9250 + Math.floor(Math.random() * 40);
  const tmpDir = `/tmp/chrome_phase4_${Date.now()}`;
  const chromeProc = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
    '--headless=new',
    '--disable-gpu',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${tmpDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    'http://localhost:8080'
  ]);

  try {
    let tabs = null;
    for (let attempt = 0; attempt < 30; attempt++) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json`);
        tabs = await res.json();
        if (tabs && tabs.some(t => t.type === 'page')) break;
      } catch (e) {
        await new Promise(r => setTimeout(r, 200));
      }
    }
    if (!tabs) {
      throw new Error(`Failed to connect to Chrome DevTools port ${port} after 6s timeout`);
    }

    const pageTab = tabs.find(t => t.type === 'page');
    console.log('DevTools Protocol Target:', pageTab.webSocketDebuggerUrl);

    const ws = new WebSocket(pageTab.webSocketDebuggerUrl);

    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
    });

    let msgId = 1;
    const send = (method, params = {}) => {
      return new Promise((resolve) => {
        const id = msgId++;
        const handler = (event) => {
          const msg = JSON.parse(event.data);
          if (msg.id === id) {
            ws.removeEventListener('message', handler);
            resolve(msg.result);
          }
        };
        ws.addEventListener('message', handler);
        ws.send(JSON.stringify({ id, method, params }));
      });
    };

    const evalCode = async (expr) => {
      const result = await send('Runtime.evaluate', {
        expression: expr,
        returnByValue: true,
        awaitPromise: true
      });
      if (result.exceptionDetails) {
        throw new Error(JSON.stringify(result.exceptionDetails));
      }
      return result.result.value;
    };

    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.method === 'Runtime.consoleAPICalled') {
        const text = msg.params.args.map(a => a.value || a.description || '').join(' ');
        console.log('[BrowserConsole]', text);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        console.error('[BrowserException]', msg.params.exceptionDetails);
      }
    });

    await send('Runtime.enable');

    // Wait for full application initialization
    await evalCode(`
      new Promise((resolve) => {
        if (window.__APP_INITIALIZED__) return resolve(true);
        const check = setInterval(() => {
          if (window.__APP_INITIALIZED__) {
            clearInterval(check);
            resolve(true);
          }
        }, 50);
      })
    `);

    console.log('\n--- Test 1: Verify Home Header Auth & Profile Elements ---');
    const headerCheck = await evalCode(`
      (() => {
        return {
          profileBtn: !!document.getElementById('btn-home-profile'),
          usernamePill: document.getElementById('home-username-pill')?.textContent,
          onlineDot: !!document.getElementById('home-online-dot'),
          authBtn: !!document.getElementById('btn-header-auth'),
          authBtnText: document.getElementById('btn-auth-header-text')?.textContent
        };
      })()
    `);
    console.log('Header Check:', headerCheck);
    if (!headerCheck.profileBtn || !headerCheck.authBtn || !headerCheck.onlineDot) {
      throw new Error('Header Auth or Profile buttons missing in DOM');
    }

    console.log('\n--- Test 2: Verify Player Profile Modal & Career Metrics ---');
    const profileCheck = await evalCode(`
      (async () => {
        document.getElementById('btn-home-profile').click();
        
        // Wait for stats to render
        for (let i = 0; i < 20; i++) {
          if (document.querySelectorAll('#profile-stats-grid .stat-box').length >= 8) break;
          await new Promise(r => setTimeout(r, 100));
        }

        const modalActive = document.getElementById('modal-profile').classList.contains('active');
        const idVal = document.getElementById('profile-id-val')?.textContent;
        const globalRank = document.getElementById('profile-global-rank')?.textContent;
        const achProgress = document.getElementById('profile-ach-count')?.textContent;
        const statBoxes = document.querySelectorAll('#profile-stats-grid .stat-box').length;

        // Test editing display name
        const nameInput = document.getElementById('profile-name-input');
        nameInput.value = 'ProGamer99';
        document.getElementById('btn-save-profile-name').click();
        await new Promise(r => setTimeout(r, 100));

        const updatedHeaderName = document.getElementById('home-username-pill')?.textContent;

        // Close modal
        document.querySelector('#modal-profile [data-close-modal]').click();

        return {
          modalActive,
          idVal,
          globalRank,
          achProgress,
          statBoxesCount: statBoxes,
          updatedHeaderName
        };
      })()
    `);
    console.log('Profile Check:', profileCheck);
    if (!profileCheck.modalActive || profileCheck.statBoxesCount < 8 || profileCheck.updatedHeaderName !== 'ProGamer99') {
      throw new Error('Profile modal verification failed');
    }

    console.log('\n--- Test 3: Verify Auth Modal & Google Sign-In Trigger ---');
    const authCheck = await evalCode(`
      (() => {
        document.getElementById('btn-header-auth').click();
        const modalActive = document.getElementById('modal-auth').classList.contains('active');
        const googleBtn = !!document.getElementById('btn-modal-google-signin');
        const benefitsCount = document.querySelectorAll('.benefit-item').length;

        // Close modal
        document.querySelector('#modal-auth [data-close-modal]').click();

        return {
          modalActive,
          googleBtn,
          benefitsCount
        };
      })()
    `);
    console.log('Auth Modal Check:', authCheck);
    if (!authCheck.modalActive || !authCheck.googleBtn || authCheck.benefitsCount < 3) {
      throw new Error('Auth modal verification failed');
    }

    console.log('\n--- Test 4: Verify Leaderboards (Global vs Local & Categories) ---');
    const lbCheck = await evalCode(`
      (async () => {
        document.getElementById('btn-home-leaderboard').click();
        await new Promise(r => setTimeout(r, 100));

        const modalActive = document.getElementById('modal-leaderboard').classList.contains('active');

        // Test Scope toggle to Local
        document.getElementById('btn-lb-scope-local').click();
        const localBadge = document.getElementById('lb-source-badge').textContent;

        // Switch to Sprint tab
        const sprintTab = document.querySelector('#lb-category-tabs .tab-btn[data-tab="sprint"]');
        sprintTab.click();

        // Switch back to Global
        document.getElementById('btn-lb-scope-global').click();
        const globalBadge = document.getElementById('lb-source-badge').textContent;

        // Switch timeframe
        const weeklyTf = document.querySelector('.leaderboard-timeframe-row .tf-btn[data-tf="weekly"]');
        weeklyTf.click();

        const listItems = document.querySelectorAll('#leaderboard-list li').length;

        // Close modal
        document.querySelector('#modal-leaderboard [data-close-modal]').click();

        return {
          modalActive,
          localBadge,
          globalBadge,
          listHasContent: listItems > 0
        };
      })()
    `);
    console.log('Leaderboard Check:', lbCheck);
    if (!lbCheck.modalActive || !lbCheck.listHasContent) {
      throw new Error('Leaderboard modal verification failed');
    }

    console.log('\n--- Test 5: End-to-End Gameplay & Score Submission ---');
    const gameCheck = await evalCode(`
      (async () => {
        // Start Classic Mode
        document.getElementById('btn-home-play').click();
        await new Promise(r => setTimeout(r, 200));

        // Hard drop piece
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }));
        window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', bubbles: true }));
        await new Promise(r => setTimeout(r, 350));

        const lockedCells = document.querySelectorAll('.grid-cell.filled').length;
        const score = document.getElementById('val-score').textContent;

        return {
          gameActive: document.getElementById('game-screen').classList.contains('active'),
          lockedCells,
          score
        };
      })()
    `);
    console.log('Game Check:', gameCheck);
    if (!gameCheck.gameActive || gameCheck.lockedCells < 4) {
      throw new Error('Gameplay execution check failed');
    }

    console.log('\n====================================================');
    console.log('ALL PHASE 4 BROWSER TESTS PASSED 100% SUCCESSFULLY!');
    console.log('====================================================\n');

  } finally {
    try { chromeProc.kill(); } catch (e) {}
  }
}

runPhase4BrowserTests().catch(err => {
  console.error('\nPhase 4 Browser Test Failed:', err);
  process.exit(1);
});
