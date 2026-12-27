// A headless Chrome or Brave for the tests of Live TV, driven over its debugging port. CHROME=<path> picks another one.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const program =
  process.env.CHROME ||
  [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].find(p => fs.existsSync(p));
export const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function open(before) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'calm-live-'));
  const child = spawn(
    program,
    [
      '--headless=new',
      '--mute-audio',
      '--no-first-run',
      '--autoplay-policy=no-user-gesture-required',
      '--remote-debugging-port=0',
      '--user-data-dir=' + profile,
      '--window-size=1920,1080',
      'about:blank',
    ],
    { stdio: 'ignore' }
  );
  const close = async () => {
    const gone = new Promise(r => child.once('exit', r));
    child.kill();
    await Promise.race([gone, sleep(3000)]);
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  };
  try {
    let port = 0;
    for (let i = 0; i < 100 && !port; i++) {
      await sleep(100);
      try {
        port = +fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0];
      } catch (_) {}
    }
    // on a busy machine the browser answers before its tab is there
    let tab;
    for (let i = 0; i < 100 && !tab; i++) {
      if (i) await sleep(100);
      tab = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page');
    }
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((done, failed) => (ws.addEventListener('open', done), ws.addEventListener('error', failed)));
    const waiting = new Map(),
      errors = [];
    let n = 0;
    ws.addEventListener('message', m => {
      const d = JSON.parse(m.data);
      if (d.id) waiting.get(d.id)?.(d), waiting.delete(d.id);
      if (d.method === 'Runtime.exceptionThrown')
        errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
    });
    const send = (method, params = {}) =>
      new Promise(done => {
        waiting.set(++n, done);
        ws.send(JSON.stringify({ id: n, method, params }));
      });
    const js = async expression => {
      const r = (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result;
      if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: before });
    return {
      js,
      errors,
      close,
      go: url => send('Page.navigate', { url }),
      type: text => send('Input.insertText', { text }),
      async key(code) {
        const text = code === 13 ? '\r' : undefined;
        await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', windowsVirtualKeyCode: code, text });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: code });
      },
      /** Keys right after each other: a busy computer cannot put a pause between them. */
      async keys(...codes) {
        const all = codes.flatMap(code => ['rawKeyDown', 'keyUp'].map(type => ({ type, windowsVirtualKeyCode: code })));
        await Promise.all(all.map(e => send('Input.dispatchKeyEvent', e)));
      },
      /** Waits until the expression is true. */
      async until(expression, ms = 8000) {
        for (const end = Date.now() + ms; Date.now() < end; await sleep(40)) if (await js(`!!(${expression})`)) return true;
        return false;
      },
      async shot(file) {
        const r = await send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(file, Buffer.from(r.result.data, 'base64'));
      },
    };
  } catch (e) {
    await close();
    throw e;
  }
}
