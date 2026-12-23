'use strict';
// A player's place in a room: kept through a reload or a dropped connection,
// given up on leaving, and never held by two tabs at once.

const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { Server } = require('socket.io');
const { io } = require('socket.io-client');
const config = require('../src/config');
const { GameEngine } = require('../src/game');
const { registerSocketHandlers } = require('../src/socketHandlers');

const questions = [1, 2, 3].map((n) => ({
  id: 'q' + n,
  topic: 'T',
  text: 'Question ' + n,
  options: ['a', 'b', 'c', 'd'],
  correct: 0,
  explanation: 'because',
  difficulty: 'hard'
}));

async function until(fn, what) {
  const end = Date.now() + 3000;
  while (Date.now() < end) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail('timed out: ' + what);
}

for (const password of ['', 'letmein']) {
  describe(password ? 'player place, password room' : 'player place, open room', () => {
    const savedPassword = config.SHARED_PASSWORD;
    let engine, sio, url, socks;

    beforeEach(async () => {
      config.SHARED_PASSWORD = password;
      socks = [];
      engine = new GameEngine({
        sets: { s: { id: 's', name: 'Set', description: '', questions } },
        order: ['s'],
        store: { getUsed: () => [], markUsed() {}, resetUsed() {} },
        winScore: 3,
        timerSeconds: 0
      });
      const manager = {
        get: (c) => (c === '1234' ? { engine, hostAdmin: null } : null),
        touch() {},
        list: () => [],
        sweep() {}
      };
      const server = http.createServer();
      sio = new Server(server);
      registerSocketHandlers(sio, manager);
      await new Promise((r) => server.listen(0, r));
      url = 'http://localhost:' + server.address().port;
    });
    afterEach(() => {
      config.SHARED_PASSWORD = savedPassword;
      socks.forEach((s) => s.close());
      sio.close();
    });

    async function join(playerId, pw = password) {
      const sock = io(url, { forceNew: true, transports: ['websocket'] });
      socks.push(sock);
      const c = { sock, state: null, joined: null, error: null, replaced: false };
      sock.on('state', (s) => (c.state = s));
      sock.on('joined', (p) => (c.joined = p));
      sock.on('joinError', (e) => (c.error = e));
      sock.on('replaced', () => (c.replaced = true));
      sock.emit('player:join', { playerId, name: playerId, password: pw, code: '1234' });
      await until(() => c.joined || c.error, 'an answer to the join');
      return c;
    }
    const place = (id) => engine.game.players[id];

    async function startMatch() {
      const one = await join('one');
      const two = await join('two');
      engine.drawTeams();
      engine.start();
      return { one, two };
    }

    test('a closed connection (reload or drop) gets the same place back', async () => {
      const { one } = await startMatch();
      const { team, publicId } = place('one');
      one.sock.close();
      await until(() => !place('one').connected, 'marked as away');
      const back = await join('one');
      assert.strictEqual(back.joined.publicId, publicId);
      assert.strictEqual(place('one').team, team);
      assert.strictEqual(place('one').connected, true);
      back.sock.emit('team:vote', { answer: 1, question: 1 });
      await until(() => engine.game.votes[team] === 1, 'can still vote');
    });

    test('two tabs with one id: the newer takes over, the older closing changes nothing', async () => {
      const { one: older } = await startMatch();
      const { team } = place('one');
      const newer = await join('one');
      await until(() => older.replaced, 'the older tab is told');
      assert.strictEqual(engine.connectedPlayers().length, 2, 'one player, not two');

      older.sock.emit('team:vote', { answer: 3, question: 1 });
      older.sock.close();
      await until(() => sio.sockets.sockets.size === 2, 'older tab gone');
      assert.strictEqual(place('one').connected, true, 'the newer tab keeps the place');
      assert.strictEqual(engine.game.votes[team], null, 'the older tab cannot vote');
      newer.sock.emit('team:vote', { answer: 2, question: 1 });
      // The server counts the vote before the tab hears back, so wait for the tab.
      await until(() => newer.state.ownVote === 2, 'the newer tab sees its vote');
      assert.strictEqual(engine.game.votes[team], 2);
      assert.strictEqual(newer.replaced, false, 'never told it was replaced');
    });

    test('leaving gives the place up for good', async () => {
      const { one, two } = await startMatch();
      const { publicId } = place('one');
      one.sock.emit('player:leave');
      await until(() => !place('one'), 'removed');
      await until(() => two.state.players.length === 1, 'others see it');

      one.state = null;
      two.sock.emit('team:vote', { answer: 1, question: 1 });
      await until(() => two.state.ownVote === 1, 'the match goes on');
      assert.strictEqual(one.state, null, 'no more updates after leaving');

      const again = await join('one');
      assert.notStrictEqual(again.joined.publicId, publicId);
      assert.strictEqual(place('one').team, null, 'the old id does not bring the team back');
    });

    if (password) {
      test('a wrong password does not touch the place', async () => {
        const { one } = await startMatch();
        const thief = await join('one', 'nope');
        assert.ok(thief.error);
        assert.strictEqual(one.replaced, false);
        assert.strictEqual(place('one').connected, true);
      });
    }
  });
}
