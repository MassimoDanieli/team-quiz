'use strict';
// A real Chrome and a real server for the browser tests, without extra packages.
// SKIPPED where Chrome is missing (set CHROME_PATH to point at one), but an error on CI.

const assert = require('node:assert');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const STARTUP = 60000; // a busy CI machine can take long to start Chrome

const chrome = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium'
].find((p) => p && fs.existsSync(p));
const skip = chrome && globalThis.WebSocket ? false : 'needs Chrome and Node 22 or newer';
if (skip && process.env.CI) throw new Error('Not skipped on CI: ' + skip);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await Promise.resolve(fn()).catch(() => null);
    if (value) return value;
    await sleep(30);
  }
  assert.fail('timed out: ' + what);
}
const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer().listen(0, () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

// Starts both. The host account is host / hostpass1, the super-admin root / rootpass1.
// `onEvent` gets Chrome's own events, such as a request that was held back.
// `env` adds server settings, such as a room password.
async function start(onEvent = () => {}, env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tq-chrome-'));
  let ws;
  const processes = [];
  async function stop() {
    if (ws) ws.close();
    for (const p of processes) {
      if (p.exitCode !== null || p.signalCode) continue;
      const gone = new Promise((r) => p.once('exit', r));
      p.kill();
      await gone;
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
  try {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync('hostpass1', salt, 64).toString('hex');
    fs.writeFileSync(
      path.join(dir, 'admins.json'),
      JSON.stringify([{ username: 'host', salt, hash, createdAt: '', createdBy: 'test' }])
    );
    const [port, debugPort] = [await freePort(), await freePort()];
    const url = 'http://localhost:' + port;
    processes.push(
      spawn(process.execPath, ['server.js'], {
        cwd: ROOT,
        stdio: 'ignore',
        env: {
          ...process.env,
          PORT: port,
          REDIS_URL: '',
          SHARED_PASSWORD: '',
          SUPER_ADMIN_USER: 'root',
          SUPER_ADMIN_PASSWORD: 'rootpass1',
          DATA_FILE: path.join(dir, 'state.json'),
          ADMINS_FILE: path.join(dir, 'admins.json'),
          LOG_LEVEL: 'error',
          ...env
        }
      }),
      spawn(
        chrome,
        [
          '--headless=new',
          '--remote-debugging-port=' + debugPort,
          '--user-data-dir=' + path.join(dir, 'chrome'),
          '--no-first-run',
          '--disable-features=OverlayScrollbar', // always visible, as on Windows
          ...(process.env.CI ? ['--no-sandbox'] : []),
          'about:blank'
        ],
        { stdio: 'ignore' }
      )
    );
    await until(() => fetch(url + '/healthz').then((r) => r.ok), 'the server', STARTUP);
    const tab = await until(
      () =>
        fetch(`http://localhost:${debugPort}/json`)
          .then((r) => r.json())
          .then((l) => l.find((t) => t.type === 'page')),
      'Chrome',
      STARTUP
    );
    ws = new globalThis.WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.onopen = resolve;
      ws.onerror = reject;
    });
    let next = 0;
    const waiting = new Map();
    ws.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      if (!m.id) return onEvent(m);
      if (waiting.has(m.id)) waiting.get(m.id)(m);
      waiting.delete(m.id);
    };
    const send = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = ++next;
        waiting.set(id, (m) => (m.error ? reject(new Error(m.error.message)) : resolve(m.result)));
        ws.send(JSON.stringify({ id, method, params }));
      });
    const run = async (expression) => {
      const r = await send('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true
      });
      if (r.exceptionDetails) throw new Error(expression + ': ' + r.exceptionDetails.text);
      return r.result.value;
    };
    await send('Page.enable');
    return { url, send, run, stop };
  } catch (err) {
    await stop();
    throw err;
  }
}

module.exports = { ROOT, skip, until, start };
