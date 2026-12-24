'use strict';
// The look of a game, on the server: only the three known ones, never changed during a
// question, and the same for everyone who is in the game or joins it later.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { io } = require('socket.io-client');
const { Server } = require('socket.io');

const { GameEngine } = require('../src/game');
const { LOOKS } = require('../src/validation');
const { RoomManager } = require('../src/rooms');
const { loadSets } = require('../src/questions');
const admins = require('../src/admins');

const { sets, order } = loadSets(path.join(__dirname, '..', 'questions'));
const store = { getUsed: () => [], markUsed() {}, resetUsed() {} };

function engine() {
  const e = new GameEngine({ sets, order, store, winScore: 1, timerSeconds: 0 });
  e.join('a', 'Ada');
  e.join('b', 'Bob');
  return e;
}

describe('the look of a game', () => {
  test('it starts as Maths primer, and is part of what everyone gets', () => {
    const e = engine();
    for (const role of ['host', 'player']) assert.strictEqual(e.publicState(role).look, 'primer');
    assert.ok(e.setLook('plain'));
    for (const role of ['host', 'player']) assert.strictEqual(e.publicState(role).look, 'plain');
  });

  test('before the match and between questions, never during one', () => {
    const e = engine();
    for (const pickFirst of [false, true]) {
      assert.ok(e.setLook('road-sign'), 'in the lobby');
      e.setPickFirst(pickFirst);
      e.drawTeams();
      assert.ok(e.setLook('plain'), 'teams are drawn');
      e.start();
      if (pickFirst) e.game.step = 'think';
      assert.strictEqual(e.setLook('primer'), false, 'a question is open');
      if (pickFirst) {
        e.startDiscussion();
        assert.strictEqual(e.setLook('primer'), false, 'the discussion');
      }
      assert.strictEqual(e.look, 'plain');
      e.reveal();
      assert.ok(e.setLook('road-sign'), 'the answer is on screen');
      e.endMatch();
      assert.strictEqual(e.look, 'road-sign', 'the match is over');
      assert.ok(e.setLook('plain'), 'after the match');
      assert.strictEqual(e.look, 'plain', 'at once');
      e.resetMatch();
      assert.strictEqual(e.look, 'plain', 'it stays for the next match');
    }
  });

  test('chosen while an answer is shown, it waits for the next question', () => {
    for (const after of ['next', 'endMatch', 'resetMatch']) {
      const e = engine();
      const looks = () => {
        const [host, player] = ['host', 'player'].map((role) => e.publicState(role));
        assert.deepStrictEqual([player.look, player.nextLook], [host.look, host.nextLook]);
        return [host.look, host.nextLook];
      };
      e.drawTeams();
      e.start();
      e.game.current.correct = 0;
      e.reveal();
      assert.strictEqual(e.game.phase, 'reveal');
      assert.ok(e.setLook('plain'));
      assert.deepStrictEqual(looks(), ['primer', 'plain']);
      assert.ok(e.setLook('primer'), 'the host changes their mind');
      assert.deepStrictEqual(looks(), ['primer', null]);
      e.setLook('plain');
      e.setLook('road-sign');
      assert.deepStrictEqual(looks(), ['primer', 'road-sign']);
      e[after]();
      assert.notStrictEqual(e.game.phase, 'reveal');
      assert.deepStrictEqual(looks(), ['road-sign', null], after);
    }
  });

  test('nothing but the three names', () => {
    const e = engine();
    for (const bad of [undefined, null, '', 'Plain', 'usual', 'toString', ['plain'], {}, 1])
      assert.strictEqual(e.setLook(bad), false);
    assert.strictEqual(e.look, 'primer');
  });

  test('every look but the default has its values in play.css', () => {
    const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'play.css'), 'utf8');
    const named = [...css.matchAll(/^\[data-look='([^']+)'\] \{/gm)].map((m) => m[1]);
    assert.deepStrictEqual([...new Set(named)], LOOKS.slice(1));
  });
});

describe('the look of a game, over the network', () => {
  let server, ioServer, manager, port;
  const socks = [];
  const verify = admins.verify;
  before(async () => {
    admins.verify = (name) => /^host/.test(name);
    manager = new RoomManager({ sets, order, store, winScore: 3, timerSeconds: 0 });
    server = http.createServer();
    ioServer = new Server(server);
    require('../src/socketHandlers').registerSocketHandlers(ioServer, manager);
    await new Promise((r) => server.listen(0, r));
    port = server.address().port;
  });
  after(() => {
    admins.verify = verify;
    socks.forEach((s) => s.close());
    ioServer.close();
  });

  function connect(event, data) {
    const s = io('http://localhost:' + port, { forceNew: true, transports: ['websocket'] });
    socks.push(s);
    s.got = {};
    s.onAny((name, value) => (s.got[name] = value));
    s.emit(event, data);
    return s;
  }
  async function until(fn, what) {
    const end = Date.now() + 5000;
    while (Date.now() < end) {
      if (fn()) return;
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.fail('timed out: ' + what);
  }
  const look = (s) => s.got.state?.look;
  const player = (code, playerId) => connect('player:join', { playerId, name: playerId, code });

  test('players, the big screen and late joiners get it; other games don’t', async () => {
    const host = connect('admin:login', { username: 'host1', password: 'x' });
    const other = connect('admin:login', { username: 'host2', password: 'x' });
    await until(() => look(host) && look(other), 'two games');
    const { code } = host.got.adminAuthOk;
    const ada = player(code, 'ada');
    const bob = player(code, 'bob');
    const screen = connect('spectator:join', { code });
    await until(() => [ada, bob, screen].every((s) => look(s) === 'primer'), 'everyone in');

    host.emit('host:setLook', { look: 'road-sign' });
    await until(() => [host, ada, bob, screen].every((s) => look(s) === 'road-sign'), 'the look');
    assert.strictEqual(look(other), 'primer');

    // Not from a player, nor from the big screen.
    ada.emit('host:setLook', { look: 'plain' });
    screen.emit('host:setLook', { look: 'plain' });
    const late = player(code, 'late');
    const lateScreen = connect('spectator:join', { code });
    await until(() => late.got.state && lateScreen.got.state, 'the late ones');
    assert.strictEqual(late.got.joined.look, 'road-sign', 'known before the page is drawn');
    assert.strictEqual(lateScreen.got.spectating.look, 'road-sign');
    assert.strictEqual(look(late), 'road-sign');

    host.emit('host:drawTeams');
    host.emit('host:start');
    await until(() => host.got.state.phase === 'question', 'a question');
    host.emit('host:setLook', { look: 'plain' });
    await until(() => host.got.hostError, 'an answer');
    assert.match(host.got.hostError.reason, /while a question is open/);
    assert.strictEqual(manager.get(code).engine.look, 'road-sign');
  });
});
