'use strict';
// The top bar must not move when you go from page to page, sign in, or join a
// game. Measured in a real Chrome, so this needs no extra packages; the browser
// part is SKIPPED where Chrome is missing (set CHROME_PATH to point at one).
// SHOW_TABLE=1 prints every measurement.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { io } = require('socket.io-client');
const { ROOT, skip, until, start } = require('./helpers/chrome');

const PUBLIC = path.join(ROOT, 'public');
const PAGES = ['index', 'host', 'guide', 'tech', 'admin'];
const WIDTHS = [1440, 1280, 600, 390, 320];
const read = (file) => fs.readFileSync(path.join(PUBLIC, file), 'utf8');

describe('top bar, source', () => {
  test('the same brand, links and order on every page', () => {
    const header = (page) => {
      const html = read(page + '.html');
      const nav = html.match(/<header class="bar">[\s\S]*?<\/nav>/)[0];
      const more = html.match(/<footer class="site-foot"[\s\S]*?<\/footer>/)[0];
      assert.match(nav + more, new RegExp(`href="/${page}.html" aria-current="page"`), page);
      return nav.replace(/ aria-current="page"| id="siteNav"/g, '').replace(/\s+/g, ' ');
    };
    PAGES.forEach((page) => assert.strictEqual(header(page), header('index'), page));
  });

  test('the same footer on every page, with Technical overview and Admin', () => {
    const footer = (page) =>
      read(page + '.html')
        .match(/<footer class="site-foot"[\s\S]*?<\/footer>/)[0]
        .replace(/ aria-current="page"/g, '');
    assert.deepStrictEqual(footer('index').match(/href="\/[^"]*"/g), [
      'href="/tech.html"',
      'href="/admin.html"'
    ]);
    PAGES.forEach((page) => assert.strictEqual(footer(page), footer('index'), page));
    // The big screen shows the signature with the final result instead.
    const unsigned = footer('index').replace(/ *<p class="made">.*<\/p>\n/, '');
    assert.strictEqual(footer('spectate'), unsigned);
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
    brand: seen(bar.querySelector('.brand')) && text(bar.querySelector('.brand')),
    links,
    buttons: [...bar.querySelectorAll('button')].filter(seen).map((b) => b.textContent),
    inside: [...bar.querySelectorAll('*')]
      .filter(seen)
      .every((el) => el.getBoundingClientRect().bottom <= bar.getBoundingClientRect().bottom),
    scrollbar: innerWidth - root.clientWidth,
    track: getComputedStyle(root).scrollbarColor.match(/rgb\([^)]*\)/g)[1],
    page: getComputedStyle(root).backgroundColor,
    // Up to the scrollbar, or to the edge of the window without one.
    reaches:
      bar.getBoundingClientRect().x === 0 && bar.getBoundingClientRect().right === root.clientWidth,
    sideways: root.scrollWidth - root.clientWidth,
    scrolls: root.scrollHeight > root.clientHeight
  };
}

describe('top bar, in Chrome', { skip }, () => {
  let browser, send, run, url, host;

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
  const resize = (width, height = 800) =>
    send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false
    });

  const BIG = [
    [1280, 720],
    [1920, 1080]
  ];
  const big = []; // { state, size, ...measure() }
  async function recordBig(state) {
    for (const [width, height] of BIG) {
      await resize(width, height);
      big.push({ state, width, height, ...(await run(`(${measure})()`)) });
    }
    await resize(1280);
  }

  const results = []; // { state, width, ...measure() }
  async function record(state) {
    for (const width of WIDTHS) {
      await resize(width);
      results.push({ state, width, ...(await run(`(${measure})()`)) });
    }
    await resize(1280);
  }

  before(async () => {
    browser = await start();
    ({ send, run, url } = browser);
    await resize(1280);
  });

  after(async () => {
    if (host) host.close();
    if (browser) await browser.stop();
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

    await open('spectate');
    await recordBig('signed out');
    await run(`document.getElementById('codeInput').value = '${code}';
      document.querySelector('form').requestSubmit()`);
    await until(() => shown('qpanel'), 'the question on the big screen');
    await recordBig('question');
    other.close();

    if (process.env.SHOW_TABLE) console.log(JSON.stringify(results));
  });

  for (const width of WIDTHS) {
    test(`${width} px: nothing in the bar moves or changes size`, () => {
      const rows = results.filter((r) => r.width === width);
      const [first] = rows;
      assert.strictEqual(rows.length, PAGES.length * 2 + 2);
      assert.strictEqual(Object.keys(first.links).length, 3);
      for (const row of rows) {
        const what = `${row.state}, ${width} px`;
        assert.strictEqual(row.bar, first.bar, 'bar: ' + what);
        assert.strictEqual(row.padding, first.padding, 'padding: ' + what);
        // On phones the game details need the whole line, so the name steps aside.
        const inGame = row.state.startsWith('player');
        if (inGame && width < 640) assert.strictEqual(row.brand, false, what);
        else assert.deepStrictEqual(row.brand, first.brand, 'Team Quiz: ' + what);
        assert.strictEqual(row.bar.split(' ')[3], '52', 'one line: ' + what);
        if (inGame) assert.deepStrictEqual(row.links, {}, what);
        else assert.deepStrictEqual(row.links, first.links, 'links: ' + what);
        assert.ok(row.reaches, 'no empty strip beside the bar: ' + what);
        assert.notStrictEqual(row.track, row.page, 'the scrollbar can be seen: ' + what);
        assert.ok(row.scrollbar > 0, 'tested with a visible scrollbar: ' + what);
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

  test('the big screen fills the whole window, with no scrollbar', () => {
    assert.strictEqual(big.length, BIG.length * 2);
    for (const row of big) {
      const what = `${row.state}, ${row.width}x${row.height}`;
      assert.ok(row.reaches, 'the bar reaches the edge: ' + what);
      assert.strictEqual(row.scrollbar, 0, 'no scrollbar: ' + what);
      assert.ok(!row.scrolls && row.sideways <= 0, 'nothing to scroll: ' + what);
    }
  });

  test('hover and keyboard focus change nothing but the underline and outline', async () => {
    await open('guide');
    const still = JSON.stringify(await run(`(${measure})()`));
    for (let i = 0; i < 3; i++) {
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
