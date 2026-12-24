'use strict';
// Whatever a client sends, it is refused or ignored: the server stays up, and other
// people's games go on. Every event in src/messages.js is covered; a new one has to be
// added there before the server can listen to it.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { io } = require('socket.io-client');
const { Server } = require('socket.io');

const ROOT = path.join(__dirname, '..');
const { MESSAGES, read } = require('../src/messages');
const { GameEngine } = require('../src/game');
const { RoomManager } = require('../src/rooms');
const { loadSets } = require('../src/questions');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await sleep(15);
  }
  assert.fail('timed out: ' + what);
}
const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer().listen(0, () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

// ---- Values no page ever sends ----
const LIAR = { toString: 1, valueOf: 1 }; // breaks String(), Number() and +
const DEEP = JSON.parse('['.repeat(2000) + ']'.repeat(2000));
const OWN_PROTO = JSON.parse('{"__proto__":{"code":"1234","token":"x"},"constructor":1}');
const HUGE = 'x'.repeat(9000);
const SPECIAL = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf'];
const ANYWHERE = [undefined, null, true, [], ['1234'], {}, LIAR, DEEP, 1.5, -1, 1e21];
const PAYLOADS = [null, 0, 'text', true, [], [null], LIAR, DEEP, OWN_PROTO];

const TEXT = [...ANYWHERE, 1234, HUGE];
const ID = [...TEXT, '', ...SPECIAL];
const NUMBER = [...ANYWHERE, '3', '', HUGE, 1e6 + 1];
const BAD = {
  username: TEXT,
  password: TEXT,
  current: TEXT,
  next: TEXT,
  token: [...TEXT, ''],
  name: TEXT,
  code: TEXT,
  playerId: ID,
  stackId: ID,
  seconds: NUMBER,
  score: [...NUMBER, 0, 21],
  answer: [...NUMBER, 4],
  question: NUMBER,
  on: [undefined, null, 0, 1, 'true', '', [], [true], {}, LIAR, DEEP, HUGE],
  team: [...TEXT, 'C', 'a', '', ...SPECIAL],
  look: [...TEXT, 'Plain', 'usual', '', ...SPECIAL, ['plain']],
  tiers: [undefined, null, true, 5, 'hard', {}, LIAR, [LIAR], [null], [HUGE], Array(50).fill('pro')]
};
const GOOD = {
  username: 'someone',
  password: 'a password',
  current: 'a password',
  next: 'a password',
  token: 'abc',
  name: 'Ada',
  code: '0000',
  playerId: 'id-1',
  stackId: 'git-workflow',
  seconds: 30,
  score: 3,
  answer: 1,
  question: 1,
  on: true,
  team: 'A',
  look: 'plain',
  tiers: ['hard']
};
const OPTIONAL = ['player:join password', 'spectator:join password', 'team:vote question'];
const fieldsOf = (event) => Object.keys(MESSAGES[event].fields || {});
const goodFor = (event) => Object.fromEntries(fieldsOf(event).map((f) => [f, GOOD[f]]));

// Every message with exactly one thing wrong.
function badMessages(event) {
  const fields = fieldsOf(event);
  if (!fields.length) return [];
  const list = PAYLOADS.map((payload) => ({ event, payload }));
  for (const field of fields)
    for (const value of BAD[field]) {
      if (value === undefined && OPTIONAL.includes(event + ' ' + field)) continue;
      list.push({ event, field, payload: { ...goodFor(event), [field]: value } });
    }
  return list;
}
const show = (v) => (JSON.stringify(v) || 'nothing').slice(0, 80);

describe('messages: what is let through', () => {
  test('every event the server listens to is in the list', () => {
    const source = fs.readFileSync(path.join(ROOT, 'src', 'socketHandlers.js'), 'utf8');
    const direct = [...source.matchAll(/socket\.on\((.*?),/g)].map((m) => m[1]);
    assert.deepStrictEqual(direct.sort(), ["'disconnect'", 'event']);
    const used = [...source.matchAll(/^\s+on\('([^']+)'/gm)].map((m) => m[1]);
    assert.deepStrictEqual(used.sort(), Object.keys(MESSAGES).sort());
  });

  test('a good message passes, with the listed fields only', () => {
    for (const event of Object.keys(MESSAGES)) {
      const good = goodFor(event);
      assert.deepStrictEqual(read(event, { ...good, extra: 1 }).data, good, event);
    }
    const { data } = read('player:join', { playerId: 'a', name: '', code: ' 1234 ' });
    assert.deepStrictEqual(data, { playerId: 'a', name: '', code: ' 1234 ', password: undefined });
  });

  for (const event of Object.keys(MESSAGES))
    test(`${event}: every wrong value is refused`, () => {
      for (const { payload, field } of badMessages(event)) {
        const r = read(event, payload);
        assert.strictEqual(r.data, undefined, `${field}: ${show(payload)}`);
      }
      // Events without fields take no notice of what comes with them.
      if (!fieldsOf(event).length)
        for (const payload of PAYLOADS) assert.deepStrictEqual(read(event, payload).data, {});
    });
});

describe('the game itself', () => {
  const { sets, order } = loadSets(path.join(ROOT, 'questions'));
  const store = { getUsed: () => [], markUsed() {}, resetUsed() {} };
  const engine = () => new GameEngine({ sets, order, store, winScore: 3, timerSeconds: 60 });

  test('special names are players like any other', () => {
    const e = engine();
    for (const id of SPECIAL) {
      assert.strictEqual(e.teamOf(id), null);
      assert.strictEqual(e.leave(id), false);
      assert.strictEqual(e.setConnected(id, false), false);
      assert.strictEqual(e.vote(id, 1), false);
      assert.strictEqual(e.pick(id, 1, 1), false);
      assert.strictEqual(e.pickOf(id), null);
      assert.ok(e.join(id, id).ok);
    }
    assert.strictEqual(e.playerCount(), SPECIAL.length);
    assert.ok(e.drawTeams().ok);
    assert.ok(e.start().ok);
    assert.ok(e.publicState('host').current);
  });

  test('a question set or a time that isn’t one changes nothing', () => {
    const e = engine();
    for (const id of [...SPECIAL, null, LIAR, ['git-workflow'], ''])
      assert.strictEqual(e.setStack(id), false);
    for (const s of [null, '', '30', [], [30], true, LIAR, 1.5, -1, 601])
      assert.strictEqual(e.setTimer(s), false);
    assert.strictEqual(e.timerSeconds, 60);
    assert.ok(e.publicState('host').totalQuestions > 0);
  });
});

test('an error in one game doesn’t reach another', async () => {
  const { sets, order } = loadSets(path.join(ROOT, 'questions'));
  const store = { getUsed: () => [], markUsed() {}, resetUsed() {} };
  const manager = new RoomManager({ sets, order, store, winScore: 3, timerSeconds: 1 });
  const server = http.createServer();
  const ioServer = new Server(server);
  require('../src/socketHandlers').registerSocketHandlers(ioServer, manager);
  await new Promise((r) => server.listen(0, r));
  const socks = [];
  try {
    const join = (code, playerId) => {
      const s = io('http://localhost:' + server.address().port, { forceNew: true });
      socks.push(s);
      s.on('state', (state) => (s.state = state));
      s.emit('player:join', { playerId, name: playerId, code });
      return s;
    };
    const broken = manager.create('one');
    const fine = manager.create('two');
    const eve = join(broken.code, 'eve');
    const [ada, bob] = [join(fine.code, 'ada'), join(fine.code, 'bob')];
    await until(() => eve.state && ada.state?.players.length === 2 && bob.state, 'everyone in');
    const fail = () => {
      throw new Error('on purpose');
    };
    let ticks = 0;
    const checkTimeout = () => (ticks++, fail());
    Object.assign(broken.room.engine, { vote: fail, checkTimeout, leave: fail });
    broken.room.engine.setConnected = fail;
    fine.room.engine.drawTeams();
    fine.room.engine.start();
    eve.emit('team:vote', { answer: 1 });
    eve.emit('player:leave');
    eve.close();
    // The clock of the other game still runs, and its players hear about it.
    await until(() => ada.state.phase === 'reveal' && bob.state.phase === 'reveal', 'the reveal');
    assert.strictEqual(ticks, 1, 'a broken clock is left alone, and doesn’t fill the log');
  } finally {
    socks.forEach((s) => s.close());
    ioServer.close();
  }
});

const REDIS_BASE = process.env.REDIS_TEST_URL || '';
for (const backend of ['files', 'Redis']) {
  const skip = backend === 'Redis' && !REDIS_BASE && 'set REDIS_TEST_URL to run with Redis';
  describe(`a real server (${backend})`, { skip }, () => {
    let dir, proc, url, port, raw;
    let logs = '';
    let people = 0;
    const socks = [];
    const clearKeys = async () => {
      const keys = await raw.keys('quiz:*');
      if (keys.length) await raw.del(...keys);
    };
    const account = (username) => {
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = crypto.scryptSync('hostpass1', salt, 64).toString('hex');
      return { username, salt, hash, createdAt: '', createdBy: 'test' };
    };

    before(async () => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tq-input-'));
      fs.writeFileSync(
        path.join(dir, 'admins.json'),
        JSON.stringify([account('host'), account('other-host')])
      );
      let REDIS_URL = '';
      if (backend === 'Redis') {
        const u = new URL(REDIS_BASE);
        u.pathname = '/11'; // apart from the other tests
        REDIS_URL = u.href;
        raw = new (require('ioredis'))(REDIS_URL);
        await clearKeys();
      }
      port = await freePort();
      url = 'http://localhost:' + port;
      proc = spawn(process.execPath, ['server.js'], {
        cwd: ROOT,
        env: {
          ...process.env,
          PORT: port,
          REDIS_URL,
          SHARED_PASSWORD: '',
          SUPER_ADMIN_USER: 'root',
          SUPER_ADMIN_PASSWORD: 'rootpass1',
          DATA_FILE: path.join(dir, 'state.json'),
          ADMINS_FILE: path.join(dir, 'admins.json'),
          LOG_LEVEL: 'info'
        }
      });
      proc.stdout.on('data', (d) => (logs += d));
      proc.stderr.on('data', (d) => (logs += d));
      await until(healthy, 'the server');
    });
    after(async () => {
      socks.forEach((s) => s.close());
      if (proc) proc.kill('SIGKILL');
      if (raw) {
        await clearKeys();
        raw.disconnect();
      }
      fs.rmSync(dir, { recursive: true, force: true });
    });
    const healthy = () =>
      fetch(url + '/healthz').then(
        (r) => r.ok,
        () => false
      );
    async function stillFine() {
      assert.ok(await healthy(), 'the server answers');
      assert.strictEqual(proc.exitCode, null, logs.slice(-2000));
      // Refused at the door, not saved by the guard behind it.
      assert.doesNotMatch(logs, /could not be handled|request failed/);
    }

    // Each connection has its own address, so the limits on wrong passwords and codes,
    // which are per address, don't hide what is behind them.
    function connect() {
      people++;
      const extraHeaders = { 'x-forwarded-for': `10.0.${people >> 8}.${people & 255}` };
      const s = io(url, { forceNew: true, transports: ['websocket'], extraHeaders });
      socks.push(s);
      s.got = [];
      s.onAny((name, data) => {
        s.got.push(name);
        if (name === 'state') s.state = data;
        if (name === 'adminAuthOk') s.code = data.code;
      });
      return s;
    }
    async function signIn(username) {
      const s = connect();
      s.emit('admin:login', { username, password: 'hostpass1' });
      await until(() => s.state, username);
      return s;
    }
    async function asSuper() {
      const s = connect();
      s.emit('super:login', { username: 'root', password: 'rootpass1' });
      await until(() => s.got.includes('superState'), 'the super-admin');
      return s;
    }

    test('every wrong value, on every event, from someone allowed to send it', async () => {
      const host = await signIn('other-host');
      const { winScore, timerSeconds, stackId, teams, difficulty } = host.state;
      const { pickFirst, pickSeconds } = host.state;
      const picks = { pickFirst, pickSeconds };
      const before = { winScore, timerSeconds, stackId, teams, difficulty, ...picks };

      await Promise.all(
        Object.keys(MESSAGES)
          .filter((event) => fieldsOf(event).length)
          .flatMap((event) => {
            const all = badMessages(event);
            const parts = [];
            while (all.length) parts.push(all.splice(0, 40));
            return parts.map((part) => [event, part]);
          })
          .map(async ([event, part]) => {
            let s;
            if (/^(host:|admin:change)/.test(event)) s = await signIn('other-host');
            else if (/^super:(?!login|resume)/.test(event)) s = await asSuper();
            else s = connect();
            if (event === 'team:vote' || event === 'player:pick') {
              s.emit('player:join', { playerId: 'voter-' + people, name: 'V', code: host.code });
              await until(() => s.got.includes('joined'), 'a player');
            }
            s.got.length = 0;
            const { refusal } = MESSAGES[event];
            const answers = () => s.got.filter((name) => refusal && name === refusal[0]).length;
            for (const [i, { field, payload }] of part.entries()) {
              s.emit(event, payload);
              await sleep(50); // under the limit of messages per second
              if (refusal)
                await until(
                  () => answers() === i + 1,
                  `${event} ${field}: ${show(payload)}`,
                  30000
                );
            }
            s.close();
          })
      );

      host.emit('host:rerollNames');
      await sleep(200);
      const now = host.state;
      for (const key of [
        'winScore',
        'timerSeconds',
        'stackId',
        'difficulty',
        ...Object.keys(picks)
      ])
        assert.deepStrictEqual(now[key], before[key], key);
      assert.strictEqual(now.players.length, 0);
      await stillFine();
    });

    test('broken connections and oversized messages', async () => {
      const frames = [
        '',
        '4',
        '42',
        '42[]',
        '42[null]',
        '42{}',
        '42["player:join"',
        '42["__proto__",{}]',
        '42["constructor",{}]',
        '42["error",{}]',
        '42["disconnect"]',
        '42["connection",{}]',
        '42["newListener",{}]',
        '42["player:join",null]',
        '4299999999999["team:vote",null]',
        '43["x"]',
        '430[]',
        '44{}',
        '40/__proto__,',
        '40{"toString":1}',
        '41',
        '451-["player:join",{"_placeholder":true,"num":0}]',
        '451-["player:join",{"_placeholder":true,"num":"length"}]',
        '4599999999-["x"]',
        '42["player:join",' + '['.repeat(4000) + ']'.repeat(4000) + ']',
        '42["player:join",{"name":"' + 'x'.repeat(50000) + '"}]',
        '\u0000\uffff',
        '9999'
      ];
      await Promise.all(
        frames.map(async (frame) => {
          const ws = new globalThis.WebSocket(
            url.replace('http', 'ws') + '/socket.io/?EIO=4&transport=websocket'
          );
          ws.onerror = () => {};
          let ready = false;
          ws.onmessage = ({ data }) => {
            if (String(data)[0] === '0') ws.send('40');
            else if (String(data).startsWith('40')) ready = true;
          };
          await until(() => ready, 'a connection');
          ws.send(frame);
          ws.send(new Uint8Array([4, 0, 255, 254]));
          await sleep(300);
          ws.close();
        })
      );
      await stillFine();
    });

    test('broken web requests', async () => {
      const request = (text) =>
        new Promise((resolve) => {
          let answer = '';
          const s = net.connect(port, 'localhost', () => s.write(text));
          s.setTimeout(1500, () => s.destroy());
          s.on('data', (d) => (answer += d));
          s.on('error', () => {});
          s.on('close', () => resolve(answer));
        });
      const addresses = [
        '/%',
        '/%c0',
        '/%00',
        '/%2e%2e/%2e%2e/etc/passwd',
        '/../src/admins.js',
        '/..%2fpackage.json',
        '//',
        '//example.com/%2e%2e',
        '/__proto__',
        '/constructor',
        '/config?__proto__[x]=1&toString=1',
        '/healthz?' + 'a=1&'.repeat(2000),
        '/config/%ff',
        '/instructions.html?%',
        '/overview.html/%',
        '/' + 'x'.repeat(30000),
        '/socket.io/',
        '/socket.io/?EIO=4',
        '/socket.io/?EIO=__proto__&transport=constructor',
        '/socket.io/?EIO=4&transport=polling&sid=__proto__',
        '/socket.io/?EIO=4&transport=websocket&sid=toString',
        '/socket.io/%',
        '*',
        'nonsense'
      ];
      const methods = ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'TRACE', 'NOPE'];
      const requests = addresses.flatMap((address) =>
        methods.map(
          (m) =>
            `${m} ${address} HTTP/1.1\r\nHost: x\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`
        )
      );
      requests.push(
        '\r\n\r\n',
        'GET / HTTP/9.9\r\n\r\n',
        'GET / HTTP/1.1\r\nHost: x\r\nX: ' + 'y'.repeat(40000) + '\r\n\r\n',
        'POST /config HTTP/1.1\r\nHost: x\r\nContent-Length: -1\r\n\r\n',
        'POST /config HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\nzz\r\n',
        'GET /play.css HTTP/1.1\r\nHost: x\r\nConnection: close\r\nRange: bytes=9-1,-\r\n\r\n',
        'GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\nIf-None-Match: %\r\nIf-Modified-Since: x\r\n\r\n',
        'GET / HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n',
        'GET /socket.io/?EIO=4&transport=websocket HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\n' +
          'Upgrade: websocket\r\nSec-WebSocket-Key: bad\r\nSec-WebSocket-Version: 99\r\n\r\n',
        'POST /socket.io/?EIO=4&transport=polling HTTP/1.1\r\nHost: x\r\nConnection: close\r\n' +
          'Content-Length: 4\r\n\r\n\u0000{"a'
      );
      while (requests.length)
        for (const answer of await Promise.all(requests.splice(0, 40).map(request))) {
          assert.doesNotMatch(answer, /^HTTP\/1\.1 5/);
          assert.ok(
            !answer.includes(ROOT) && !answer.includes('node_modules'),
            answer.slice(0, 400)
          );
          assert.doesNotMatch(answer, /scryptSync|root:/);
        }
      await stillFine();
    });

    for (const withPicks of [false, true])
      test(`random bad input to every event while a match is played${withPicks ? ', with first picks' : ''}`, async (t) => {
        const seed = Number(process.env.INPUT_SEED) || crypto.randomInt(1e9);
        t.diagnostic('INPUT_SEED=' + seed);
        let n = seed;
        const random = (max) => {
          n = (Math.imul(n, 1103515245) + 12345) >>> 0;
          return (n >>> 8) % max;
        };
        const one = (list) => list[random(list.length)];

        // The match: 4 players and a big screen.
        const host = await signIn('host');
        const closed = [];
        const watch = (s) => s.on('roomClosed', () => closed.push(s.id));
        const players = ['p1', 'p2', 'p3', 'p4'].map((playerId) => {
          const s = connect();
          watch(s);
          s.emit('player:join', { playerId, name: playerId, code: host.code });
          return s;
        });
        const screen = connect();
        watch(screen);
        screen.emit('spectator:join', { code: host.code });
        await until(() => screen.state && host.state.players.length === 4, 'everyone in');
        if (withPicks) host.emit('host:setPickFirst', { on: true });
        host.emit('host:drawTeams');
        await until(() => host.state.phase === 'ready', 'teams');

        // The others: strangers who know the code, another host, their players, a super-admin.
        const rival = await signIn('other-host');
        const values = [...new Set([...Object.values(BAD).flat(), ...Object.values(GOOD).flat()])];
        const events = Object.keys(MESSAGES);
        const sent = new Map(events.map((e) => [e, 0]));
        const makePayload = (event) => {
          if (random(4) === 0) return one(PAYLOADS);
          const payload = {};
          for (const field of [...fieldsOf(event), one(SPECIAL)]) {
            if (random(8) === 0) continue; // missing
            const from = [values, BAD[field] || values, [GOOD[field]]][random(3)];
            Object.defineProperty(payload, field, { value: one(from), enumerable: true });
          }
          if ('code' in payload && random(2))
            return { ...payload, code: one([host.code, rival.code]) };
          return payload;
        };
        const roles = [connect, connect, () => signIn('other-host'), asSuper, joined, connect];
        async function joined() {
          const s = connect();
          s.emit('player:join', { playerId: 'r' + people, name: 'R', code: rival.code });
          return s;
        }
        let over = false;
        const attackers = Array.from({ length: 24 }, async (_, i) => {
          let s = await roles[i % roles.length]();
          for (let k = 0; !over || k < events.length; k++) {
            if (!s.connected && k % 20 === 19) s = await roles[i % roles.length]();
            const event = k < events.length ? events[(k + i) % events.length] : one(events);
            const payload = makePayload(event);
            const how = random(30);
            if (how < 3) s.emit(event);
            else if (how < 6) s.emit(event, payload, one(values));
            else if (how < 9) s.emit(event, payload, () => {});
            else s.emit(event, payload);
            sent.set(event, sent.get(event) + 1);
            await sleep(45); // under the limit, or the server would not even look
          }
        });

        try {
          await sleep(300);
          host.emit('host:start');
          for (let q = 1; q <= 3; q++) {
            await until(
              () => host.state.phase === 'question' && host.state.questionNumber === q,
              'question ' + q
            );
            await sleep(900);
            const { correct } = host.state.current;
            assert.strictEqual(host.state.step, withPicks ? 'think' : undefined);
            if (withPicks) {
              players.forEach((s) => s.emit('player:pick', { answer: correct, question: q }));
              await until(() => screen.state.step === 'discuss', 'the discussion');
            }
            const of = (team) =>
              players[
                ['p1', 'p2', 'p3', 'p4'].findIndex(
                  (name) => host.state.players.find((p) => p.name === name)?.team === team
                )
              ];
            of('A').emit('team:vote', { answer: correct, question: q });
            await until(() => screen.state.votes.A, 'the vote of A');
            of('B').emit('team:vote', { answer: (correct + 1) % 4, question: q });
            await until(() => ['reveal', 'gameover'].includes(host.state.phase), 'the reveal');
            assert.strictEqual(host.state.teams.A.score, q);
            assert.strictEqual(host.state.teams.B.score, 0);
            if (q < 3) host.emit('host:next');
          }
          await until(
            () => [host, screen, ...players].every((s) => s.state.phase === 'gameover'),
            'the end, on every page'
          );
          assert.strictEqual(screen.state.winner, 'A');
        } finally {
          over = true;
          await Promise.all(attackers);
        }
        assert.deepStrictEqual(closed, [], 'the game was never closed');
        host.emit('host:closeRoom'); // the next match gets its own game
        await until(() => closed.length === players.length + 1, 'the game closed');
        for (const [event, count] of sent) assert.ok(count >= 24, event + ' ' + count);
        t.diagnostic([...sent.values()].reduce((a, b) => a + b) + ' messages');
        await stillFine();
      });
  });
}
