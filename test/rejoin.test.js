'use strict';
// A refresh must give a player the same place back, whatever code was in the
// address they opened, and a wrong code must not cost them a place in a game
// that is still open. Real games, in Chrome. SKIPPED where Chrome is missing.

const { test, describe, before, after, afterEach } = require('node:test');
const assert = require('node:assert');
const { io } = require('socket.io-client');
const { skip, until: wait, start } = require('./helpers/chrome');

const until = (fn, what) => wait(fn, what, 6000);

const WRONG = '0000'; // codes start at 1000

for (const password of ['', 'letmein']) {
  describe(password ? 'refresh, with a room password' : 'refresh', { skip }, () => {
    let browser, run, send, url;
    let hosts = [];
    let socks = [];
    before(async () => {
      browser = await start(undefined, { SHARED_PASSWORD: password });
      ({ run, send, url } = browser);
    });
    after(() => browser && browser.stop());
    afterEach(async () => {
      // The host would get the same game back in the next test.
      hosts.forEach((h) => h.emit('host:closeRoom'));
      try {
        await until(async () => !(await page()).inGame, 'the game closed');
      } finally {
        [...hosts, ...socks].forEach((s) => s.close());
        hosts = [];
        socks = [];
      }
    });

    // A game with its host and one other player.
    async function game() {
      const g = { state: null, code: null };
      g.host = io(url, { transports: ['websocket'], forceNew: true });
      hosts.push(g.host);
      g.host.on('adminAuthOk', (m) => (g.code = m.code));
      g.host.on('state', (s) => (g.state = s));
      g.host.emit('admin:login', { username: 'host', password: 'hostpass1' });
      await until(() => g.code, 'a game');
      const tom = io(url, { transports: ['websocket'], forceNew: true });
      tom.emit('player:join', { playerId: 'tom-' + g.code, name: 'Tom', code: g.code, password });
      socks.push(tom);
      g.giulia = () => (g.state ? g.state.players.filter((p) => p.name === 'Giulia') : []);
      return g;
    }
    async function open(query) {
      await run('window.leaving = true');
      await send('Page.navigate', { url: url + '/index.html' + query });
      await loaded();
    }
    async function refresh() {
      await run('window.leaving = true');
      await send('Page.reload');
      await loaded();
    }
    const loaded = () =>
      until(
        () => run(`!window.leaving && document.readyState === 'complete' && socket.connected`),
        'the page'
      );
    const fresh = async (query) => {
      await open('');
      await run('sessionStorage.clear(); localStorage.clear()');
      await open(query);
    };
    const page = () =>
      run(`(() => {
        const $ = (id) => document.getElementById(id);
        return {
          inGame: !$('gameScreen').hidden,
          team: $('teamHeading').textContent,
          code: $('codeInput').value,
          error: $('loginError').textContent,
          url: location.search
        };
      })()`);
    async function join(code) {
      if (password) await until(() => run(`!document.getElementById('pwWrap').hidden`), 'password');
      await run(`(() => {
        const $ = (id) => document.getElementById(id);
        ${code ? `$('codeInput').value = '${code}';` : ''}
        $('nameInput').value = 'Giulia';
        $('pwInput').value = '${password}';
        $('joinBtn').click();
      })()`);
    }
    const inGame = () => until(async () => (await page()).inGame, 'in the game');
    // Without a password the page rejoins by itself; with one, the player types it again.
    async function back(g) {
      if (password) {
        assert.strictEqual((await page()).code, g.code, 'the form has the code of the game');
        await join();
      }
      await inGame();
    }
    async function startMatch(g) {
      await until(() => g.giulia().length === 1 && g.state.players.length === 2, 'two players');
      g.host.emit('host:drawTeams');
      await until(() => g.state.phase === 'ready', 'teams');
      g.host.emit('host:start');
      await until(() => g.state.phase === 'question', 'the match');
      const me = g.giulia()[0];
      const name = g.state.teams[me.team].name;
      await until(async () => (await page()).team === name, 'the team on the page');
      return { me, name };
    }
    async function samePlace(g, { me, name }) {
      await until(async () => (await page()).team === name, 'the same team');
      assert.deepStrictEqual(g.giulia(), [me], 'one Giulia, with the same place');
    }

    test('joined with another code than the one in the address', async () => {
      const g = await game();
      await fresh('?room=' + WRONG);
      assert.strictEqual((await page()).code, WRONG, 'the address fills the field');
      await join(g.code);
      await inGame();
      const place = await startMatch(g);
      await refresh();
      await back(g);
      await samePlace(g, place);
      assert.strictEqual((await page()).url, '?room=' + g.code, 'the address is corrected');
    });

    test('a wrong code in the address keeps the place', async () => {
      const g = await game();
      await fresh('?room=' + g.code);
      await join();
      await inGame();
      const place = await startMatch(g);
      await open('?room=' + WRONG);
      await back(g);
      await samePlace(g, place);
    });

    test('a wrong code typed in the form keeps the place', async () => {
      const g = await game();
      await fresh('');
      await join(g.code);
      await inGame();
      const place = await startMatch(g);
      // To the form with the place still kept, as after a refused password.
      await run(`leaveGame('')`);
      await join(WRONG);
      await until(async () => /No game with that code/.test((await page()).error), 'the error');
      assert.strictEqual((await page()).code, WRONG, 'what was typed stays');
      await refresh();
      await back(g);
      await samePlace(g, place);
    });

    test('when the game is over, its place is forgotten and an invitation still works', async () => {
      const g = await game();
      await fresh('');
      await join(g.code);
      await inGame();
      await startMatch(g);
      await open('?room=' + g.code);
      await back(g);
      g.host.emit('host:closeRoom');
      await until(async () => !(await page()).inGame, 'the game closed');
      const now = await page();
      assert.match(now.error, /closed this game/);
      assert.deepStrictEqual([now.code, now.url], ['', ''], 'the dead code is gone');
      await refresh();
      const after = await page();
      assert.deepStrictEqual([after.inGame, after.code, after.error], [false, '', '']);
      assert.strictEqual(await run(`sessionStorage.getItem('quizPlayerId')`), null);

      // A place in a game that closed meanwhile, and an invitation to an open one.
      const next = await game();
      await run(`sessionStorage.setItem('quizPlayerId', 'old-id');
        sessionStorage.setItem('quizRoomCode', '${g.code}')`);
      await open('?room=' + next.code);
      // With a password the page can't ask by itself whether the old game is still open.
      if (password) await join();
      await until(async () => (await page()).code === next.code, 'the invitation is in the form');
      assert.strictEqual((await page()).error, 'That game is over.');
      await join();
      await inGame();
      assert.strictEqual((await page()).url, '?room=' + next.code);
    });
  });
}
