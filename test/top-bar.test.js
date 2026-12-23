'use strict';
// The top bar must not move when you go from page to page, sign in, or join a
// game. Measured in a real Chrome, so this needs no extra packages; the browser
// part is SKIPPED where Chrome is missing (set CHROME_PATH to point at one).
// SHOW_TABLE=1 prints every measurement.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { io } = require('socket.io-client');

const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const PAGES = ['index', 'host', 'guide', 'tech', 'admin'];
const WIDTHS = [1440, 1280, 600, 390, 320];
const read = (file) => fs.readFileSync(path.join(PUBLIC, file), 'utf8');

describe('top bar, source', () => {
  test('the same brand, links and order on every page', () => {
    const header = (page) => {
      const html = read(page + '.html');
      const nav = html.match(/<header class="bar">[\s\S]*?<\/nav>/)[0];
      assert.match(nav, new RegExp(`href="/${page}.html" aria-current="page"`), page);
      return nav.replace(/ aria-current="page"| id="siteNav"/g, '').replace(/\s+/g, ' ');
    };
    PAGES.forEach((page) => assert.strictEqual(header(page), header('index'), page));
  });

  test('styled in play.css only; the big screen may enlarge its own', () => {
    for (const file of fs.readdirSync(PUBLIC).filter((f) => f.endsWith('.css'))) {
      if (file === 'play.css') continue;
      const rules = read(file).match(/[^{}]*\.(bar|brand)\b[^{}]*\{/g) || [];
      const own = rules.filter((r) => !(file === 'spectate.css' && r.includes('.big .bar')));
      assert.deepStrictEqual(own, [], file);
    }
  });

  test('every page preloads both weights of the font', () => {
    for (const page of [...PAGES, 'spectate']) {
      for (const weight of [400, 700]) {
        assert.match(
          read(page + '.html'),
          new RegExp(`rel="preload" href="/fonts/andika-${weight}-`)
        );
      }
    }
  });
});

const chrome = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium'
].find((p) => p && fs.existsSync(p));
const skip = chrome && globalThis.WebSocket ? false : 'needs Chrome and Node 22 or newer';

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
const STARTUP = 60000; // a busy CI machine can take long to start Chrome
const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer().listen(0, () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

// Runs in the page.
/* global document, getComputedStyle, innerWidth */
function measure() {
  const box = (el) => {
    const r = el.getBoundingClientRect();
    return [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 100) / 100).join(' ');
  };
  const text = (el) => {
    const s = getComputedStyle(el);
    return { box: box(el), font: `${s.fontSize} ${s.fontWeight} ${s.fontFamily.split(',')[0]}` };
  };
  const seen = (el) => el.getClientRects().length > 0;
  const bar = document.querySelector('.bar');
  const links = {};
  bar.querySelectorAll('nav a').forEach((a) => {
    if (seen(a)) links[a.textContent] = text(a);
  });
  const root = document.documentElement;
  return {
    bar: box(bar),
    padding: getComputedStyle(bar).padding,
    brand: text(bar.querySelector('.brand')),
    links,
    buttons: [...bar.querySelectorAll('button')].filter(seen).map((b) => b.textContent),
    inside: [...bar.querySelectorAll('*')]
      .filter(seen)
      .every((el) => el.getBoundingClientRect().bottom <= bar.getBoundingClientRect().bottom),
    scrollbar: innerWidth - root.clientWidth,
    sideways: root.scrollWidth - root.clientWidth,
    scrolls: root.scrollHeight > root.clientHeight
  };
}

describe('top bar, in Chrome', { skip }, () => {
  let dir, server, browser, ws, url, host;
  let next = 0;
  const waiting = new Map();

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++next;
      waiting.set(id, (m) => (m.error ? reject(new Error(m.error.message)) : resolve(m.result)));
      ws.send(JSON.stringify({ id, method, params }));
    });
  async function run(expression) {
    const r = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true
    });
    if (r.exceptionDetails) throw new Error(expression + ': ' + r.exceptionDetails.text);
    return r.result.value;
  }
  const shown = (id) => run(`!!document.getElementById('${id}').getClientRects().length`);
  async function open(page) {
    await run('window.leaving = true');
    await send('Page.navigate', { url: `${url}/${page}.html` });
    await until(() => run(`!window.leaving && document.readyState === 'complete'`), page);
    await run('document.fonts.ready.then(() => true)');
  }
  const fill = (form, values) =>
    run(`(() => {
      for (const [id, v] of Object.entries(${JSON.stringify(values)}))
        document.getElementById(id).value = v;
      document.getElementById('${form}').requestSubmit();
    })()`);
  const resize = (width) =>
    send('Emulation.setDeviceMetricsOverride', {
      width,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false
    });

  const results = []; // { state, width, ...measure() }
  async function record(state) {
    for (const width of WIDTHS) {
      await resize(width);
      results.push({ state, width, ...(await run(`(${measure})()`)) });
    }
    await resize(1280);
  }

  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tq-top-bar-'));
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync('hostpass1', salt, 64).toString('hex');
    fs.writeFileSync(
      path.join(dir, 'admins.json'),
      JSON.stringify([{ username: 'host', salt, hash, createdAt: '', createdBy: 'test' }])
    );
    const [port, debugPort] = [await freePort(), await freePort()];
    url = 'http://localhost:' + port;
    server = spawn(process.execPath, ['server.js'], {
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
        LOG_LEVEL: 'error'
      }
    });
    browser = spawn(
      chrome,
      [
        '--headless=new',
        '--remote-debugging-port=' + debugPort,
        '--user-data-dir=' + path.join(dir, 'chrome'),
        '--no-first-run',
        ...(process.env.CI ? ['--no-sandbox'] : []),
        'about:blank'
      ],
      { stdio: 'ignore' }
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
    ws.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      if (waiting.has(m.id)) waiting.get(m.id)(m);
      waiting.delete(m.id);
    };
    await send('Page.enable');
    await resize(1280);
  });

  after(async () => {
    if (host) host.close();
    if (ws) ws.close();
    for (const p of [browser, server].filter(Boolean)) {
      if (p.exitCode !== null || p.signalCode) continue;
      const gone = new Promise((r) => p.once('exit', r));
      p.kill();
      await gone;
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  test('measure every page, signed out, signed in and in a game', async () => {
    for (const page of PAGES) {
      await open(page);
      await record(page + ', signed out');
    }

    await open('host');
    await fill('loginForm', { hostUser: 'host', hostPw: 'hostpass1' });
    await until(() => shown('signOutBtn'), 'host signed in');
    const code = await run(`document.getElementById('roomCode').textContent`);
    await open('admin');
    await fill('suLoginForm', { suUser: 'root', suPw: 'rootpass1' });
    await until(() => shown('suSignOutBtn'), 'super-admin signed in');
    for (const page of PAGES) {
      await open(page); // Host and Admin come back signed in
      if (page === 'host') await until(() => shown('signOutBtn'), 'host session');
      if (page === 'admin') await until(() => shown('suSignOutBtn'), 'admin session');
      await record(page + ', signed in');
    }

    await open('index');
    await fill('joinForm', { codeInput: code, nameInput: 'Giulia' });
    await until(() => shown('leaveBtn'), 'joined the game');
    await record('player, lobby');

    host = io(url, { transports: ['websocket'] });
    host.emit('admin:login', { username: 'host', password: 'hostpass1' });
    const other = io(url, { transports: ['websocket'], forceNew: true });
    other.emit('player:join', { playerId: 'tom', name: 'Tom', code });
    let state = null;
    other.on('state', (s) => (state = s));
    await until(() => state && state.players.length === 2, 'two players');
    // The longest names a team can have.
    ['A', 'B'].forEach((team) => host.emit('host:setName', { team, name: 'W'.repeat(24) }));
    host.emit('host:drawTeams');
    await until(() => state.phase === 'ready', 'teams drawn');
    host.emit('host:start');
    await until(() => shown('qpanel'), 'the first question');
    await record('player, question');
    other.close();

    if (process.env.SHOW_TABLE) console.log(JSON.stringify(results));
  });

  for (const width of WIDTHS) {
    test(`${width} px: nothing in the bar moves or changes size`, () => {
      const rows = results.filter((r) => r.width === width);
      const [first] = rows;
      assert.strictEqual(rows.length, PAGES.length * 2 + 2);
      assert.strictEqual(Object.keys(first.links).length, 5);
      for (const row of rows) {
        const what = `${row.state}, ${width} px`;
        assert.strictEqual(row.bar, first.bar, 'bar: ' + what);
        assert.strictEqual(row.padding, first.padding, 'padding: ' + what);
        assert.deepStrictEqual(row.brand, first.brand, 'Team Quiz: ' + what);
        if (row.state.startsWith('player')) assert.deepStrictEqual(row.links, {}, what);
        else assert.deepStrictEqual(row.links, first.links, 'links: ' + what);
        assert.ok(row.inside, 'everything fits in the bar: ' + what);
        assert.ok(row.sideways <= 0, 'no sideways scrolling: ' + what);
      }
      const signedIn = rows.filter((r) => r.buttons.includes('Sign out'));
      assert.strictEqual(signedIn.length, 2, 'Sign out was there on Host and Admin');
      assert.ok(
        rows.some((r) => r.scrolls) && (width < 1000 || rows.some((r) => !r.scrolls)),
        'pages with and without a scrollbar were compared'
      );
    });
  }

  test('hover and keyboard focus change nothing but the underline and outline', async () => {
    await open('guide');
    const still = JSON.stringify(await run(`(${measure})()`));
    for (let i = 0; i < 5; i++) {
      const at = await run(`(() => {
        const a = document.querySelectorAll('.bar nav a')[${i}];
        a.focus({ focusVisible: true });
        const r = a.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      })()`);
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
      const over = await run(
        `document.querySelectorAll('.bar nav a')[${i}].matches(':hover:focus')`
      );
      assert.ok(over, 'hovered and focused');
      assert.strictEqual(JSON.stringify(await run(`(${measure})()`)), still);
    }
  });
});
