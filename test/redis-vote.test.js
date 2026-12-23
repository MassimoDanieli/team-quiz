'use strict';

// Votes with Redis on, against REAL servers and a REAL Redis.
//
// With REDIS_URL set, Socket.IO relays broadcasts between servers. A team's
// locked answer must still reach only that team before the reveal, and every
// player in the room must still get every update.
//
// SKIPPED unless REDIS_TEST_URL is set. Use a throwaway Redis, never a real one:
//
//   docker run --rm -d --name tq-redis-test -p 127.0.0.1:6399:6379 redis:7-alpine
//   REDIS_TEST_URL=redis://127.0.0.1:6399 npm test
//   docker stop tq-redis-test
//
// Runs in database 15, so it can run next to redis-backend.test.js.

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { io } = require('socket.io-client');

const BASE = process.env.REDIS_TEST_URL || '';
const skip = BASE ? false : 'set REDIS_TEST_URL to run the Redis vote test';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(fn, what) {
  const end = Date.now() + 8000;
  while (Date.now() < end) {
    if (await fn()) return;
    await sleep(20);
  }
  assert.fail('timed out: ' + what);
}

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer().listen(0, () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

describe('votes with Redis on', { skip }, () => {
  let raw, dir;
  const servers = [];
  const socks = [];

  // Connections to this test's own database: each server adds some.
  const redisClients = async () =>
    (await raw.client('LIST')).split('\n').filter((l) => / db=15 /.test(l)).length;

  const clearKeys = async () => {
    const keys = await raw.keys('quiz:*');
    if (keys.length) await raw.del(...keys);
  };

  before(async () => {
    const url = new URL(BASE);
    url.pathname = '/15';
    const Redis = require('ioredis');
    raw = new Redis(url.href);
    await clearKeys();

    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tq-redis-vote-'));
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync('hostpass1', salt, 64).toString('hex');
    const admins = JSON.stringify([
      { username: 'host', salt, hash, createdAt: new Date().toISOString(), createdBy: 'test' }
    ]);
    for (const name of ['a', 'b']) {
      const port = await freePort();
      const before = await redisClients();
      const adminsFile = path.join(dir, name + '-admins.json');
      fs.writeFileSync(adminsFile, admins);
      const proc = spawn('node', ['server.js'], {
        cwd: path.join(__dirname, '..'),
        stdio: 'ignore',
        env: {
          ...process.env,
          PORT: String(port),
          REDIS_URL: url.href,
          ADMINS_FILE: adminsFile,
          DATA_FILE: path.join(dir, name + '-state.json'),
          SHARED_PASSWORD: '',
          TIMER_SECONDS: '0'
        }
      });
      const server = { proc, url: 'http://localhost:' + port };
      servers.push(server);
      await until(
        async () => {
          try {
            const { ok } = await fetch(server.url + '/healthz');
            return ok && (await redisClients()) > before;
          } catch {
            return false;
          }
        },
        'server ' + name + ' up with Redis on'
      );
    }
  });

  after(async () => {
    socks.forEach((s) => s.close());
    servers.forEach((s) => s.proc.kill('SIGKILL'));
    if (raw) {
      await clearKeys();
      raw.disconnect();
    }
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  function client(server, event, payload) {
    const sock = io(server.url, { forceNew: true, transports: ['websocket'] });
    socks.push(sock);
    const c = { sock, states: [], error: null, code: null, id: null };
    sock.on('state', (s) => c.states.push(s));
    sock.on('joined', (p) => (c.id = p.publicId));
    sock.on('joinError', (e) => (c.error = e));
    sock.on('adminAuthOk', (p) => (c.code = p.code));
    sock.emit(event, payload);
    return c;
  }
  const last = (c) => c.states[c.states.length - 1];

  test('a locked answer stays with its team, and everyone in the room gets every update', async () => {
    const [A, B] = servers;
    const host = client(A, 'admin:login', { username: 'host', password: 'hostpass1' });
    await until(() => host.code, 'host signed in');
    const code = host.code;

    const players = ['p1', 'p2', 'p3', 'p4'].map((id) =>
      client(A, 'player:join', { playerId: id, name: id, code })
    );
    const screen = client(A, 'spectator:join', { code });
    const room = [...players, screen];
    await until(() => room.every((c) => last(c) && last(c).players.length === 4), 'all joined');

    // A room lives on one server only: that is why sending player updates from
    // that server alone misses nobody.
    const stray = client(B, 'player:join', { playerId: 'p5', name: 'p5', code });
    await until(() => stray.error, 'the other server refuses the code');
    assert.strictEqual(stray.states.length, 0);

    host.sock.emit('host:drawTeams');
    host.sock.emit('host:start');
    await until(() => room.every((c) => last(c).phase === 'question'), 'question on every screen');

    const teamOf = (c) => last(c).players.find((p) => p.id === c.id).team;
    const teamA = players.filter((c) => teamOf(c) === 'A');
    const teamB = players.filter((c) => teamOf(c) === 'B');
    assert.strictEqual(teamA.length, 2);
    assert.strictEqual(teamB.length, 2);

    teamA[0].sock.emit('team:vote', { answer: 2, question: 1 });
    await until(() => room.every((c) => last(c).votes.A), 'everyone sees that team A voted');
    await sleep(300); // leave time for anything relayed through Redis

    teamA.forEach((c) => assert.strictEqual(last(c).ownVote, 2, 'teammates see the answer'));
    for (const c of [...teamB, screen]) {
      for (const s of c.states) {
        assert.strictEqual(s.ownVote, null, 'locked answer leaked');
        assert.ok(!('teamVotes' in s), 'locked answer leaked');
        assert.ok(!s.current || !('correct' in s.current), 'correct answer leaked');
      }
    }

    teamB[0].sock.emit('team:vote', { answer: 1, question: 1 });
    await until(() => room.every((c) => last(c).phase === 'reveal'), 'reveal on every screen');
    room.forEach((c) => assert.deepStrictEqual(last(c).teamVotes, { A: 2, B: 1 }));

    host.sock.emit('host:next');
    await until(() => room.every((c) => last(c).questionNumber === 2), 'next question everywhere');
    room.forEach((c) => assert.strictEqual(last(c).ownVote, null, 'old vote cleared'));
    assert.strictEqual(stray.states.length, 0, 'nothing reached the other server');
  });
});
