'use strict';
// Join pressed before the page is ready, as on a slow phone. Chrome holds back a
// script or the connection until the test lets it go, so nothing depends on timing.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const { io } = require('socket.io-client');
const { skip, until, start } = require('./helpers/chrome');

describe('joining before the page is ready, in Chrome', { skip }, () => {
  let browser, send, run, url, host, code;
  let held = [];

  before(async () => {
    browser = await start((m) => {
      if (m.method === 'Fetch.requestPaused') held.push(m.params.requestId);
    });
    ({ send, run, url } = browser);
    host = io(url, { transports: ['websocket'] });
    host.on('adminAuthOk', (m) => (code = m.code));
    host.emit('admin:login', { username: 'host', password: 'hostpass1' });
    await until(() => code, 'a game');
  });
  after(async () => {
    if (host) host.close();
    if (browser) await browser.stop();
  });

  // Opens the join page in a fresh tab state, holding back requests that match.
  async function openHolding(urlPattern) {
    await send('Page.navigate', { url: url + '/healthz' });
    await until(() => run(`location.pathname === '/healthz'`), 'a blank start');
    await run('sessionStorage.clear(); localStorage.clear()');
    held = [];
    await send('Fetch.enable', { patterns: [{ urlPattern }] });
    await send('Page.navigate', { url: url + '/' });
    await until(() => held.length && run(`!!document.getElementById('joinBtn')`), 'the form');
  }
  const letGo = () => send('Fetch.disable'); // continues everything held back
  const tapJoin = (gameCode, name) =>
    run(`(() => {
      window.samePage = true;
      document.getElementById('codeInput').value = '${gameCode}';
      document.getElementById('nameInput').value = '${name}';
      document.getElementById('joinBtn').click();
    })()`);
  const page = () =>
    run(`(() => {
      const $ = (id) => document.getElementById(id);
      return {
        samePage: !!window.samePage,
        code: $('codeInput').value,
        name: $('nameInput').value,
        button: $('joinBtn').textContent,
        disabled: $('joinBtn').getAttribute('aria-disabled'),
        live: $('live').textContent,
        error: $('loginError').textContent,
        inGame: !$('gameScreen').hidden
      };
    })()`);
  const waitingToJoin = {
    samePage: true,
    button: 'Connecting…',
    disabled: 'true',
    live: 'Connecting…',
    error: '',
    inGame: false
  };

  test('while the script is still loading', async () => {
    await openHolding('*/app.js');
    await tapJoin(code, 'Giulia');
    assert.deepStrictEqual(await page(), { ...waitingToJoin, code, name: 'Giulia' });
    await letGo();
    await until(async () => (await page()).inGame, 'joined once the script loaded');
    assert.ok((await page()).samePage, 'without a reload');
  });

  test('while the connection is still opening, and after it fails once', async () => {
    await openHolding('*transport=polling*');
    await until(() => run('window.earlyJoin.appReady'), 'the script');
    await tapJoin(code, 'Marco');
    await until(async () => (await page()).live, 'the announcement');
    assert.deepStrictEqual(await page(), { ...waitingToJoin, code, name: 'Marco' });

    await send('Fetch.failRequest', { requestId: held[0], errorReason: 'ConnectionFailed' });
    await until(async () => /Still trying/.test((await page()).error), 'the message');
    assert.strictEqual((await page()).button, 'Connecting…');

    await letGo();
    await until(async () => (await page()).inGame, 'joined once connected');
    assert.strictEqual((await page()).error, '');
    // One place in the game, although Join and the connection came separately.
    let state = null;
    host.on('state', (s) => (state = s));
    host.emit('host:rerollNames');
    await until(() => state, 'the host view');
    assert.strictEqual(state.players.filter((p) => p.name === 'Marco').length, 1);
  });

  test('a wrong code still gets its error, and Join works again', async () => {
    await openHolding('*/app.js');
    await tapJoin(code === '1000' ? '1001' : '1000', 'Elena');
    await letGo();
    await until(async () => (await page()).error, 'the error');
    const now = await page();
    assert.match(now.error, /No game with that code/);
    assert.deepStrictEqual([now.button, now.disabled, now.inGame], ['Join', null, false]);
    await tapJoin(code, 'Elena');
    await until(async () => (await page()).inGame, 'joined with the right code');
  });
});
