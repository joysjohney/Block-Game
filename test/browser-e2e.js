const { spawn } = require('child_process');

async function runE2ETests() {
  console.log('Starting Headless Chrome E2E Test...');
  const port = 9230 + Math.floor(Math.random() * 50);
  const tmpDir = `/tmp/chrome_test_${Date.now()}`;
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

    const pageTab = tabs.find(t => t.type === 'page' && t.url && t.url.includes('8080')) || tabs.find(t => t.type === 'page');
    console.log('Connecting to Chrome DevTools Protocol at:', pageTab.webSocketDebuggerUrl);

    const ws = new WebSocket(pageTab.webSocketDebuggerUrl);

    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
    });

    console.log('WebSocket connected. Initializing protocol...');
    let id = 1;
    const send = (method, params = {}) => {
      return new Promise((resolve) => {
        const msgId = id++;
        const handler = (event) => {
          const msg = JSON.parse(event.data);
          if (msg.id === msgId) {
            ws.removeEventListener('message', handler);
            resolve(msg.result);
          }
        };
        ws.addEventListener('message', handler);
        ws.send(JSON.stringify({ id: msgId, method, params }));
      });
    };

    const evalCode = async (expr) => {
      const res = await send('Runtime.evaluate', {
        expression: expr,
        returnByValue: true,
        awaitPromise: true
      });
      if (res && res.exceptionDetails) {
        throw new Error(JSON.stringify(res.exceptionDetails));
      }
      return res ? res.result.value : null;
    };

    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.method === 'Runtime.consoleAPICalled') {
        console.log('  [BROWSER CONSOLE]', msg.params.args.map(a => a.value !== undefined ? a.value : a.description).join(' '));
      } else if (msg.method === 'Runtime.exceptionThrown') {
        console.error('  [BROWSER EXCEPTION]', msg.params.exceptionDetails);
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

  console.log('\n--- Test 1: Verify Initial Home Screen State ---');
  const initialHome = await evalCode(`
    (() => ({
      homeActive: document.getElementById('home-screen').classList.contains('active'),
      gameActive: document.getElementById('game-screen').classList.contains('active'),
      playBtnExists: !!document.getElementById('btn-home-play')
    }))()
  `);
  console.log('Initial screen state:', initialHome);
  if (!initialHome.homeActive || initialHome.gameActive || !initialHome.playBtnExists) {
    throw new Error('Initial home screen state incorrect');
  }

  console.log('\n--- Test 2: Click Play Button & Verify Game Start ---');
  const playClickResult = await evalCode(`
    (() => {
      document.getElementById('btn-home-play').click();
      return {
        homeActive: document.getElementById('home-screen').classList.contains('active'),
        gameActive: document.getElementById('game-screen').classList.contains('active'),
        score: document.getElementById('val-score').textContent,
        level: document.getElementById('val-level').textContent,
        lines: document.getElementById('val-lines').textContent
      };
    })()
  `);
  console.log('Play click result:', playClickResult);
  if (playClickResult.homeActive || !playClickResult.gameActive) {
    throw new Error('Game did not transition to active game screen');
  }

  console.log('\n--- Test 3: Verify Board Cells, Active Piece & Next Previews ---');
  const boardCheck = await evalCode(`
    (() => {
      const activeCells = document.querySelectorAll('.grid-cell.active-piece');
      const ghostCells = document.querySelectorAll('.grid-cell.ghost-cell');
      const next1Cells = document.querySelectorAll('#preview-next-1 .mini-cell.filled');
      return {
        activeCount: activeCells.length,
        ghostCount: ghostCells.length,
        next1Count: next1Cells.length
      };
    })()
  `);
  console.log('Board elements check:', boardCheck);
  if (boardCheck.activeCount !== 4 || boardCheck.ghostCount !== 4 || boardCheck.next1Count !== 4) {
    throw new Error('Active piece or next piece not properly rendered in DOM');
  }

  console.log('\n--- Test 4: Simulate Hard Drop & Locking ---');
  const hardDropResult = await evalCode(`
    (async () => {
      // Simulate Spacebar keypress
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', bubbles: true }));
      
      // Wait for counter animation
      await new Promise(r => setTimeout(r, 350));
      
      const lockedBlocks = document.querySelectorAll('.grid-cell.filled');
      return {
        lockedCount: lockedBlocks.length,
        scoreVal: parseInt(document.getElementById('val-score').textContent.replace(/,/g, ''), 10),
        engineScore: window.tetrisGame ? window.tetrisGame.scoring.score : 0
      };
    })()
  `);
  console.log('Hard drop result:', hardDropResult);
  if (hardDropResult.lockedCount < 4) {
    throw new Error('Piece did not lock into grid after hard drop');
  }
  if (hardDropResult.scoreVal <= 0 && hardDropResult.engineScore <= 0) {
    throw new Error('Hard drop points were not awarded');
  }

  console.log('\n--- Test 5: Test Pause & Resume Controls ---');
  const pauseResult = await evalCode(`
    (() => {
      document.getElementById('btn-game-pause').click();
      const pauseModalActive = document.getElementById('modal-pause').classList.contains('active');
      document.getElementById('btn-pause-resume').click();
      const pauseModalClosed = !document.getElementById('modal-pause').classList.contains('active');
      return { pauseModalActive, pauseModalClosed };
    })()
  `);
  console.log('Pause/Resume test:', pauseResult);
  if (!pauseResult.pauseModalActive || !pauseResult.pauseModalClosed) {
    throw new Error('Pause/Resume modal did not open and close correctly');
  }

  console.log('\n--- Test 6: Test Restart ---');
  const restartResult = await evalCode(`
    (() => {
      document.getElementById('btn-restart').click();
      return {
        gameActive: document.getElementById('game-screen').classList.contains('active'),
        activeCount: document.querySelectorAll('.grid-cell.active-piece').length
      };
    })()
  `);
  console.log('Restart test:', restartResult);
  if (!restartResult.gameActive || restartResult.activeCount !== 4) {
    throw new Error('Restart failed');
  }

  console.log('\n--- Test 7: Return to Home & Test Mode Selection Hub ---');
  const modesTest = await evalCode(`
    (() => {
      document.getElementById('header-brand').click(); // Return to home
      const homeActive = document.getElementById('home-screen').classList.contains('active');
      document.getElementById('btn-home-modes').click(); // Open modes
      const modesModalActive = document.getElementById('modal-modes').classList.contains('active');
      
      // Click Sprint mode
      const sprintCard = document.querySelector('.mode-card[data-mode=\"sprint\"] .btn-mode-start');
      sprintCard.click();
      
      return {
        homeActive,
        modesModalActive,
        gameActive: document.getElementById('game-screen').classList.contains('active'),
        modeBadge: document.getElementById('hud-mode-badge').textContent
      };
    })()
  `);
  console.log('Modes test result:', modesTest);
  if (modesTest.modeBadge !== 'SPRINT' || !modesTest.gameActive) {
    throw new Error('Sprint mode selection failed');
  }

    console.log('\n====================================================');
    console.log('ALL E2E BROWSER TESTS PASSED 100% SUCCESSFULLY!');
    console.log('====================================================');
  } finally {
    try { chromeProc.kill(); } catch (e) {}
  }
}

runE2ETests().catch(err => {
  console.error('\nE2E Test Failed:', err);
  process.exit(1);
});
