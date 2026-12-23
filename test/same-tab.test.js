'use strict';
// While a page reloads, the old copy of it can still be running for a moment. Both use
// the same tab's storage, so the old one must not erase the place the new one has just
// taken. A frame shares that storage too, which makes the overlap happen every time.
// In Chrome. SKIPPED where Chrome is missing.

const { test, describe, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const { io } = require('socket.io-client');
const { skip, until, start } = require('./helpers/chrome');

describe('one place per tab', { skip }, () => {
  let browser, run, send, url, host, state, code;
  before(async () => {
    browser = await start(unframed);
    ({ run, send, url } = browser);
    await send('Fetch.enable', { patterns: [{ urlPattern: '*/index.html*' }] });
  });
  // The site forbids frames, so here the page arrives without that rule.
  async function unframed({ method, params }) {
    if (method !== 'Fetch.requestPaused') return;
    const page = await fetch(params.request.url).then((r) => r.text());
    await send('Fetch.fulfillRequest', {
      requestId: params.requestId,
      responseCode: 200,
      responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }],
      body: Buffer.from(page).toString('base64')
    });
  }
  after(async () => {
    if (browser) await browser.stop();
  });

  const giulia = () => state.players.filter((p) => p.name === 'Giulia');
  const stored = () =>
    run(`[sessionStorage.getItem('quizPlayerId'), sessionStorage.getItem('quizRoomCode')]`);

  beforeEach(async () => {
    state = null;
    host = io(url, { transports: ['websocket'], forceNew: true });
    host.on('adminAuthOk', (m) => (code = m.code));
    host.on('state', (s) => (state = s));
    host.emit('admin:login', { username: 'host', password: 'hostpass1' });
    await until(() => state, 'the host');
    await send('Page.navigate', { url: url + '/index.html?room=' + code });
    await until(
      () => run(`document.readyState === 'complete' && typeof socket !== 'undefined'`),
      'page'
    );
    await run(`document.getElementById('nameInput').value = 'Giulia';
      document.getElementById('joinForm').requestSubmit()`);
    await until(() => run('joined && !!prev'), 'in the game');
  });
  afterEach(async () => {
    host.emit('host:closeRoom');
    await until(() => run('!playerId'), 'the game closed');
    host.close();
  });

  test('the old copy of a page doesn’t erase the place of the new one', async () => {
    const [{ id }] = giulia();
    const before = await stored();
    await run(`(() => {
      const f = document.createElement('iframe');
      f.src = location.href;
      document.body.append(f);
      window.copy = f.contentWindow;
    })()`);
    await until(() => run(`copy.eval('joined && !!prev')`), 'the new copy is in the game');
    await until(() => run('!joined'), 'the old copy has been told');
    assert.deepStrictEqual(await stored(), before, 'the tab still has its place');

    await run('copy.leaving = true; copy.location.reload()');
    await until(
      () => run(`!copy.leaving && copy.eval('typeof joined !== "undefined" && joined && !!prev')`),
      'back in the game after a refresh'
    );
    assert.deepStrictEqual(
      giulia().map((p) => p.id),
      [id],
      'the same player'
    );
    // Leaving still leaves nothing behind for the next person on this computer.
    await run(`copy.document.getElementById('leaveYes').click()`);
    assert.deepStrictEqual(await stored(), [null, null]);
  });

  test('a tab whose place went to another one does erase its own', async () => {
    const [playerId] = await stored();
    const other = io(url, { transports: ['websocket'], forceNew: true });
    try {
      other.emit('player:join', { playerId, name: 'Giulia', code });
      await until(() => run('!joined'), 'told');
      assert.deepStrictEqual(await stored(), [null, null]);
      assert.match(await run(`document.getElementById('loginError').textContent`), /another tab/);
    } finally {
      other.close();
    }
  });
});
