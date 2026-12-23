'use strict';
// A locked answer belongs to the team that cast it: until the reveal, only
// that team's own players may receive it. Checked in the engine and over real
// sockets, because hiding it in the page would still send it to everyone.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { Server } = require('socket.io');
const { io } = require('socket.io-client');
const { GameEngine } = require('../src/game');
const { registerSocketHandlers } = require('../src/socketHandlers');

const memStore = () => ({ getUsed: () => [], markUsed() {}, resetUsed() {} });
const sets = {
  s: {
    id: 's',
    name: 'Set',
    description: '',
    questions: [1, 2, 3].map((n) => ({
      id: 'q' + n,
      topic: 'T',
      text: 'Question ' + n,
      options: ['a', 'b', 'c', 'd'],
      correct: 0,
      explanation: 'because',
      difficulty: 'hard'
    }))
  }
};
const newEngine = () =>
  new GameEngine({ sets, order: ['s'], store: memStore(), winScore: 3, timerSeconds: 0 });

function startedEngine() {
  const e = newEngine();
  e.join('p1', 'One');
  e.join('p2', 'Two');
  e.drawTeams();
  e.start();
  const idOf = (team) => Object.values(e.game.players).find((p) => p.team === team).id;
  return { e, a: idOf('A'), b: idOf('B') };
}

describe('own-team vote (engine)', () => {
  test('a locked answer appears only in that team’s state', () => {
    const { e, a } = startedEngine();
    assert.strictEqual(e.publicState('player', 'A').ownVote, null, 'nothing before the lock');
    e.vote(a, 2);
    assert.strictEqual(e.publicState('player', 'A').ownVote, 2);
    assert.strictEqual(e.publicState('player', 'B').ownVote, null);
    assert.strictEqual(e.publicState('player').ownVote, null, 'no team: spectators, late joiners');
    assert.ok(!('teamVotes' in e.publicState('player', 'B')));
  });

  test('answer 0 is a real vote, not an empty one', () => {
    const { e, a } = startedEngine();
    e.vote(a, 0);
    assert.strictEqual(e.publicState('player', 'A').ownVote, 0);
  });

  test('a vote meant for another question is refused', () => {
    const { e, a } = startedEngine();
    assert.strictEqual(e.vote(a, 1, 99), false);
    assert.strictEqual(e.game.votes.A, null);
    assert.strictEqual(e.vote(a, 1, 1), true);
  });
});

describe('own-team vote (sockets)', () => {
  let server, sio, url, engine;
  const socks = [];

  before(async () => {
    engine = newEngine();
    const room = { engine, hostAdmin: null };
    const manager = {
      get: (c) => (c === '1234' ? room : null),
      touch() {},
      list: () => [],
      sweep() {}
    };
    server = http.createServer();
    sio = new Server(server);
    registerSocketHandlers(sio, manager);
    await new Promise((r) => server.listen(0, r));
    url = 'http://localhost:' + server.address().port;
  });
  after(() => {
    socks.forEach((s) => s.close());
    sio.close();
  });

  function client(event, payload) {
    const sock = io(url, { forceNew: true, transports: ['websocket'] });
    socks.push(sock);
    const c = { sock, states: [] };
    sock.on('state', (s) => c.states.push(s));
    sock.emit(event, { code: '1234', ...payload });
    return c;
  }
  async function until(fn, what) {
    const end = Date.now() + 3000;
    while (Date.now() < end) {
      if (fn()) return;
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.fail('timed out: ' + what);
  }
  const last = (c) => c.states[c.states.length - 1];

  test('teammates see the locked answer; the other team and the big screen only see "voted"', async () => {
    const players = {};
    for (const id of ['p1', 'p2', 'p3', 'p4']) {
      players[id] = client('player:join', { playerId: id, name: id });
    }
    const screen = client('spectator:join', {});
    await until(() => engine.connectedPlayers().length === 4 && last(screen), 'everyone in');
    engine.drawTeams();
    engine.start();

    const ids = (team) =>
      Object.values(engine.game.players)
        .filter((p) => p.team === team)
        .map((p) => p.id);
    const [voter, mate] = ids('A');
    players[voter].sock.emit('team:vote', { answer: 3, question: 1 });

    const everyone = [...Object.values(players), screen];
    await until(() => everyone.every((c) => last(c).votes.A === true), 'vote broadcast');

    assert.strictEqual(last(players[voter]).ownVote, 3);
    assert.strictEqual(last(players[mate]).ownVote, 3);
    for (const c of [...ids('B').map((id) => players[id]), screen]) {
      for (const s of c.states) {
        assert.ok(s.ownVote === null || s.ownVote === undefined, 'answer leaked');
        assert.ok(!('teamVotes' in s), 'answer leaked');
      }
    }
  });
});
