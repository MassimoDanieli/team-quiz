'use strict';
// A player who still has a place in an open game opens an invitation to another
// one in the same tab: the page says so and asks, and nobody loses a place by
// accident. Real games, in Chrome. SKIPPED where Chrome is missing.

const { test, describe, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const { io } = require('socket.io-client');
const { skip, until: wait, start } = require('./helpers/chrome');

const until = (fn, what) => wait(fn, what, 6000);
const WRONG = '0000'; // codes start at 1000

for (const password of ['', 'letmein']) {
  describe(password ? 'invitation, with a room password' : 'invitation', { skip }, () => {
    let browser, run, send, url, root, first, second, tom;

    before(async () => {
      browser = await start(undefined, { SHARED_PASSWORD: password });
      ({ run, send, url } = browser);
      root = io(url, { transports: ['websocket'], forceNew: true });
      let state = null;
      root.on('superState', (s) => (state = s));
      root.emit('super:login', { username: 'root', password: 'rootpass1' });
      await until(() => state, 'the super-admin');
      root.emit('super:createAdmin', { username: 'host2', password: 'hostpass1' });
      await until(() => state.admins.length === 2, 'a second host');
    });
    after(async () => {
      if (root) root.close();
      if (browser) await browser.stop();
    });

    async function game(username) {
      const g = { state: null, code: null };
      g.host = io(url, { transports: ['websocket'], forceNew: true });
      g.host.on('adminAuthOk', (m) => (g.code = m.code));
      g.host.on('state', (s) => (g.state = s));
      g.host.emit('admin:login', { username, password: 'hostpass1' });
      await until(() => g.code, 'a game');
      g.giulia = () => g.state.players.filter((p) => p.name === 'Giulia');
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
    const page = () =>
      run(`(() => {
        const $ = (id) => document.getElementById(id);
        const seen = (id) => !!$(id) && $(id).getClientRects().length > 0;
        return {
          inGame: seen('gameScreen'),
          bar: $('barCode').textContent,
          team: $('teamHeading').textContent,
          ask: seen('inviteAsk') ? $('inviteText').textContent : '',
          choices: ['inviteStay', 'inviteGo'].filter(seen).map((id) => $(id).textContent),
          note: seen('inviteNote') ? $('inviteNote').textContent : '',
          focus: document.activeElement.id,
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
    const press = (id) => run(`document.getElementById('${id}').click()`);
    // Without a password the page goes back by itself; with one, the player types it.
    async function back() {
      if (password) await join();
      await until(async () => (await page()).inGame, 'back in the game');
    }

    let me, team;
    beforeEach(async () => {
      first = await game('host');
      second = await game('host2');
      await open('');
      await run('sessionStorage.clear(); localStorage.clear()');
      await open('');
      await join(first.code);
      await until(async () => (await page()).inGame, 'in the first game');
      assert.strictEqual((await page()).ask, '', 'a normal join asks nothing');
      tom = io(url, { transports: ['websocket'], forceNew: true });
      tom.emit('player:join', { playerId: 'tom', name: 'Tom', code: first.code, password });
      await until(() => first.state.players.length === 2, 'two players');
      first.host.emit('host:drawTeams');
      await until(() => first.state.phase === 'ready', 'teams');
      first.host.emit('host:start');
      await until(() => first.state.phase === 'question', 'the match');
      [me] = first.giulia();
      team = first.state.teams[me.team].name;
    });
    afterEach(async () => {
      [first, second].forEach((g) => g.host.emit('host:closeRoom'));
      await wait(async () => !(await page()).inGame, 'the games closed').finally(() =>
        [first.host, second.host, tom].forEach((s) => s.close())
      );
    });

    async function openInvitation(code) {
      await open('?room=' + code);
      if (password)
        await until(async () => (await page()).note.includes(first.code), 'the note in the form');
      await back();
      await until(async () => (await page()).ask, 'the question');
      await until(async () => (await page()).team === team, 'the same team');
      const now = await page();
      assert.match(now.ask, new RegExp(`^You’re still in game ${first.code}\\..*${code}`));
      assert.deepStrictEqual(now.choices, ['Stay in game ' + first.code, 'Leave and join ' + code]);
      assert.strictEqual(now.focus, 'inviteStay', 'the keyboard starts on the safe choice');
      assert.deepStrictEqual(first.giulia(), [me], 'the place is untouched');
      for (const width of [320, 375, 1280]) {
        await send('Emulation.setDeviceMetricsOverride', {
          width,
          height: 667,
          deviceScaleFactor: 1,
          mobile: false
        });
        const fits = await run(`(() => {
          const d = document.documentElement;
          const r = document.getElementById('inviteAsk').getBoundingClientRect();
          return d.scrollWidth <= d.clientWidth && r.top >= 0 && r.bottom < innerHeight / 2;
        })()`);
        assert.ok(fits, 'the question is on screen at ' + width);
      }
    }

    test('stay', async () => {
      await openInvitation(second.code);
      await refresh(); // without an answer
      await back();
      await until(async () => (await page()).ask, 'the question again');
      // Also in the instant before the game's first state has arrived.
      await run(`(() => {
        const state = prev;
        prev = null;
        document.getElementById('inviteStay').click();
        if (state) render(state);
      })()`);
      await until(async () => (await page()).focus === 'qtext', 'focus on the question');
      const now = await page();
      assert.deepStrictEqual([now.ask, now.url], ['', '?room=' + first.code]);
      await refresh();
      await back();
      await until(async () => (await page()).team === team, 'the same team');
      assert.strictEqual((await page()).ask, '', 'asked once');
      assert.deepStrictEqual(first.giulia(), [me]);
      assert.strictEqual(second.state.players.length, 0);
    });

    test('leave and join the other game', async () => {
      await openInvitation(second.code);
      await press('inviteGo');
      await until(async () => (await page()).bar === second.code, 'the other game');
      await until(() => second.giulia().length === 1, 'on the other host panel');
      await until(() => first.giulia().length === 0, 'gone from the first game');
      await until(async () => (await page()).focus === 'lobbyTitle', 'focus on its lobby');
      const now = await page();
      assert.deepStrictEqual(
        [now.ask, now.url, now.team],
        ['', '?room=' + second.code, 'In the lobby']
      );
      const [there] = second.giulia();
      await refresh();
      await back();
      assert.strictEqual((await page()).bar, second.code);
      await until(() => second.giulia().every((p) => p.connected !== false), 'connected again');
      assert.strictEqual(second.giulia()[0].id, there.id, 'the same place after a refresh');
    });

    test('an invitation to a game that does not exist costs nothing', async () => {
      await openInvitation(WRONG);
      await press('inviteGo');
      await until(async () => /no game 0000/.test((await page()).ask), 'the answer');
      let now = await page();
      assert.ok(now.ask.includes(`You’re still in game ${first.code}.`));
      assert.deepStrictEqual(now.choices, ['Stay in game ' + first.code]);
      assert.deepStrictEqual([now.team, now.url], [team, '?room=' + first.code]);
      assert.deepStrictEqual(first.giulia(), [me]);
      await press('inviteStay');
      now = await page();
      assert.deepStrictEqual([now.ask, now.inGame], ['', true]);
    });

    test('the first game closes before the answer', async () => {
      await openInvitation(second.code);
      first.host.emit('host:closeRoom');
      await until(async () => !(await page()).inGame, 'the game closed');
      assert.strictEqual(await run(`document.getElementById('codeInput').value`), second.code);
      assert.strictEqual((await page()).ask, '');
    });
  });
}
