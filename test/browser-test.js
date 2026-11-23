const { spawn } = require('child_process');

async function testPlay() {
  const chromeProc = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
    '--headless',
    '--disable-gpu',
    '--remote-debugging-port=9224',
    '--no-first-run',
    '--no-default-browser-check',
    'http://localhost:8080'
  ]);

  await new Promise(r => setTimeout(r, 1200));

  const res = await fetch('http://127.0.0.1:9224/json');
  const tabs = await res.json();
  const pageTab = tabs.find(t => t.type === 'page');
  console.log('Connecting to:', pageTab.webSocketDebuggerUrl);

  const ws = new WebSocket(pageTab.webSocketDebuggerUrl);

  ws.onopen = () => {
    console.log('WS Connected');
    let id = 1;
    const send = (method, params = {}) => {
      ws.send(JSON.stringify({ id: id++, method, params }));
    };

    send('Runtime.enable');
    send('Console.enable');
    send('Page.enable');

    setTimeout(() => {
      console.log('Evaluating Play button click...');
      send('Runtime.evaluate', {
        expression: `
          (() => {
            const btn = document.getElementById('btn-home-play');
            console.log('Button found?', !!btn);
            if (!btn) return 'Button not found';
            btn.click();
            return {
              homeActive: document.getElementById('home-screen')?.classList.contains('active'),
              gameActive: document.getElementById('game-screen')?.classList.contains('active')
            };
          })()
        `,
        returnByValue: true
      });
    }, 1000);

    setTimeout(() => {
      chromeProc.kill();
      process.exit(0);
    }, 3000);
  };

  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.method === 'Runtime.consoleAPICalled') {
      console.log('[BROWSER CONSOLE]', msg.params.type, msg.params.args.map(a => a.value !== undefined ? a.value : a.description));
    } else if (msg.method === 'Runtime.exceptionThrown') {
      console.error('[BROWSER EXCEPTION]', JSON.stringify(msg.params.exceptionDetails, null, 2));
    } else if (msg.result) {
      console.log('[EVAL RESULT]', JSON.stringify(msg.result));
    }
  };
}

testPlay().catch(e => {
  console.error(e);
  process.exit(1);
});
