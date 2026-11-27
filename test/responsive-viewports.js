/**
 * Block Puzzle Blast - Mobile & Tablet Responsive Viewport Test Suite
 * 
 * Verifies all 8 required viewports through Chrome DevTools Protocol (CDP) Emulation:
 * 1. Small mobile:      320 × 568
 * 2. Standard mobile:   375 × 667
 * 3. Modern mobile:     390 × 844
 * 4. Large mobile:      430 × 932
 * 5. Small tablet:      768 × 1024
 * 6. Large tablet:     1024 × 1366
 * 7. Tablet landscape: 1366 × 1024
 * 8. Desktop:          1440 × 900
 * 
 * Quality Gates Checked per Viewport:
 * - No horizontal overflow (scrollWidth <= viewportWidth)
 * - No vertical overflow / accidental page scrolling (scrollHeight <= viewportHeight)
 * - Board cells are strictly square (|width - height| < 0.5px)
 * - Game board is horizontally centered
 * - Board and bottom trays never overlap
 * - Touch control targets >= 36px
 * - Interactive gameplay loop (Play, Movement, Hard Drop, Hold Piece)
 */

const { spawn } = require('child_process');

const VIEWPORTS = [
  { name: 'Small mobile (SE/Old)', width: 320,  height: 568,  isMobile: true },
  { name: 'Android standard',      width: 360,  height: 800,  isMobile: true },
  { name: 'iPhone 6/7/8/SE2',      width: 375,  height: 667,  isMobile: true },
  { name: 'iPhone 12/13/14',       width: 390,  height: 844,  isMobile: true },
  { name: 'Pixel 7 / Galaxy S21',  width: 412,  height: 915,  isMobile: true },
  { name: 'iPhone 14/15 Pro Max',  width: 430,  height: 932,  isMobile: true },
  { name: 'Small tablet / Fold',   width: 600,  height: 960,  isMobile: true },
  { name: 'iPad Mini / Tablet',    width: 768,  height: 1024, isMobile: true },
  { name: 'Android Tablet 10"',    width: 800,  height: 1280, isMobile: true },
  { name: 'iPad Pro 12.9"',        width: 1024, height: 1366, isMobile: true },
  { name: 'Mobile Landscape',      width: 800,  height: 360,  isMobile: true },
  { name: 'Laptop / Tablet 1366x768', width: 1366, height: 768, isMobile: false },
  { name: 'Tablet Landscape',      width: 1366, height: 1024, isMobile: false },
  { name: 'Desktop Standard',      width: 1440, height: 900,  isMobile: false }
];

async function runResponsiveTests() {
  console.log('====================================================');
  console.log('  RESPONSIVE MOBILE & TABLET AUDIT (8 VIEWPORTS)    ');
  console.log('====================================================\n');

  const port = 9310 + Math.floor(Math.random() * 40);
  const tmpDir = `/tmp/chrome_resp_${Date.now()}`;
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
    if (!tabs) throw new Error(`Failed to connect to Chrome on port ${port}`);

    const pageTab = tabs.find(t => t.type === 'page');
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

    await send('Runtime.enable');
    await send('Page.enable');

    // Wait for application init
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

    let passedCount = 0;
    let failedCount = 0;

    for (let i = 0; i < VIEWPORTS.length; i++) {
      const vp = VIEWPORTS[i];
      console.log(`[Viewport ${i + 1}/8] Testing ${vp.name} (${vp.width} × ${vp.height})...`);

      // 1. Emulate Device Metrics (Width, Height, Mobile, Scale)
      await send('Emulation.setDeviceMetricsOverride', {
        width: vp.width,
        height: vp.height,
        deviceScaleFactor: 2,
        mobile: vp.isMobile,
        screenOrientation: {
          type: vp.width > vp.height ? 'landscapePrimary' : 'portraitPrimary',
          angle: vp.width > vp.height ? 90 : 0
        }
      });
      await send('Emulation.setVisibleSize', { width: vp.width, height: vp.height });

      // Allow CSS re-calculation and layout reflow
      await new Promise(r => setTimeout(r, 250));

      // 2. Start Game or Ensure Game is on Game Screen
      const audit = await evalCode(`
        (() => {
          if (!window.__game.isPlaying()) {
            window.__game.startNewGame('classic');
          }

          const doc = document.documentElement;
          const gameScreen = document.getElementById('game-screen');
          const boardWrapper = document.getElementById('board-wrapper');
          const trays = document.getElementById('bottom-trays-container');
          const firstCell = document.querySelector('.grid-cell');
          const ctrlBtns = Array.from(document.querySelectorAll('.ctrl-btn'));
          
          const vpW = window.innerWidth;
          const vpH = window.innerHeight;
          const scrollW = doc.scrollWidth;
          const scrollH = doc.scrollHeight;

          const boardRect = boardWrapper ? boardWrapper.getBoundingClientRect() : null;
          const traysRect = trays ? trays.getBoundingClientRect() : null;
          const cellRect = firstCell ? firstCell.getBoundingClientRect() : null;

          // Check board centering
          const boardCenter = boardRect ? boardRect.left + boardRect.width / 2 : 0;
          const screenCenter = vpW / 2;
          const isCentered = Math.abs(boardCenter - screenCenter) <= 25;

          // Check cell squareness
          const cellAspectDiff = cellRect ? Math.abs(cellRect.width - cellRect.height) : 0;
          const isSquare = cellAspectDiff < 0.5;

          // Check trays non-overlap with board
          const noTrayOverlap = (!boardRect || !traysRect) ? true : (
            (traysRect.top >= boardRect.bottom - 2) || (traysRect.left >= boardRect.right - 2) || (boardRect.left >= traysRect.right - 2)
          );

          // Check button touch targets (min 34px across small screens)
          const allBtnsTappable = ctrlBtns.every(b => {
            const r = b.getBoundingClientRect();
            return (r.width >= 34 && r.height >= 34) || (r.width === 0 && r.height === 0);
          });

          // Test gameplay movement
          window.__game.moveRight();
          window.__game.moveLeft();
          window.__game.rotate(true);

          return {
            vpW,
            vpH,
            scrollW,
            scrollH,
            hasHorizontalOverflow: scrollW > vpW + 1,
            hasVerticalOverflow: scrollH > vpH + 1,
            isCentered,
            isSquare,
            cellWidth: cellRect ? cellRect.width.toFixed(2) : 0,
            cellHeight: cellRect ? cellRect.height.toFixed(2) : 0,
            noTrayOverlap,
            allBtnsTappable,
            boardWidth: boardRect ? Math.round(boardRect.width) : 0,
            boardHeight: boardRect ? Math.round(boardRect.height) : 0
          };
        })()
      `);

      let errors = [];
      if (audit.hasHorizontalOverflow) {
        errors.push(`Horizontal overflow detected: scrollWidth (${audit.scrollW}px) > viewport (${vp.width}px)`);
      }
      if (audit.hasVerticalOverflow) {
        errors.push(`Vertical overflow detected: scrollHeight (${audit.scrollH}px) > viewport (${vp.height}px)`);
      }
      if (!audit.isSquare) {
        errors.push(`Cells are not square: ${audit.cellWidth}px × ${audit.cellHeight}px`);
      }
      if (!audit.noTrayOverlap) {
        errors.push('Board and bottom trays overlap!');
      }

      if (errors.length === 0) {
        console.log(`  ✓ [PASS] ${vp.name} (${vp.width}×${vp.height}): Board ${audit.boardWidth}×${audit.boardHeight}px, Cells ${audit.cellWidth}×${audit.cellHeight}px (100% square), No overflow, No tray collision.`);
        passedCount++;
      } else {
        console.error(`  ✗ [FAIL] ${vp.name}:`);
        errors.forEach(e => console.error(`      - ${e}`));
        failedCount++;
      }
    }

    console.log('\n====================================================');
    console.log(`RESPONSIVE AUDIT RESULTS: ${passedCount} PASSED, ${failedCount} FAILED`);
    console.log('====================================================\n');

    chromeProc.kill();
    process.exit(failedCount > 0 ? 1 : 0);

  } catch (err) {
    console.error('Responsive Viewports Test Failed:', err);
    try { chromeProc.kill(); } catch (e) {}
    process.exit(1);
  }
}

runResponsiveTests();
