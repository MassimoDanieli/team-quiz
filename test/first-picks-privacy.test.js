'use strict';
// First picks on a real server: every message to every connection is kept, and
// searched for what that person must not learn. Also the logs, the saved files,
// the recap and, when REDIS_TEST_URL is set, whatever passes through Redis.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { io } = require('socket.io-client');

const ROOT = path.join(__dirname, '..');
const REDIS_BASE = process.env.REDIS_TEST_URL || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what) {
  const end = Date.now() + 10000;
  while (Date.now() < end) {
    if (await fn()) return;
    await sleep(20);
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

for (const backend of ['files', 'Redis']) {
  const skip = backend === 'Redis' && !REDIS_BASE && 'set REDIS_TEST_URL to run with Redis';
  describe(`first picks on a real server (${backend})`, { skip }, () => {
    let dir, proc, url, raw, listener;
    let logs = '';
    const relayed = [];
    const socks = [];

    const clearKeys = async () => {
      const keys = await raw.keys('quiz:*');
      if (keys.length) await raw.del(...keys);
    };

    before(async () => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tq-privacy-'));
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = crypto.scryptSync('hostpass1', salt, 64).toString('hex');
      fs.writeFileSync(
        path.join(dir, 'admins.json'),
        JSON.stringify([{ username: 'host', salt, hash, createdAt: '', createdBy: 'test' }])
      );
      const env = { ...process.env, REDIS_URL: '' };
      if (backend === 'Redis') {
        const redisUrl = new URL(REDIS_BASE);
        redisUrl.pathname = '/12'; // apart from the other tests
        env.REDIS_URL = redisUrl.href;
        const Redis = require('ioredis');
        raw = new Redis(redisUrl.href);
        await clearKeys();
        listener = new Redis(redisUrl.href);
        await listener.psubscribe('*');
        listener.on('pmessageBuffer', (_pattern, _channel, data) => relayed.push(data));
      }
      const port = await freePort();
      url = 'http://localhost:' + port;
      proc = spawn(process.execPath, ['server.js'], {
        cwd: ROOT,
        env: {
          ...env,
          PORT: port,
          ADMINS_FILE: path.join(dir, 'admins.json'),
          DATA_FILE: path.join(dir, 'state.json'),
          SHARED_PASSWORD: '',
          TIMER_SECONDS: '0',
          LOG_LEVEL: 'trace'
        }
      });
      proc.stdout.on('data', (d) => (logs += d));
      proc.stderr.on('data', (d) => (logs += d));
      await until(
        () =>
          fetch(url + '/healthz').then(
            (r) => r.ok,
            () => false
          ),
        'the server'
      );
    });

    after(async () => {
      socks.forEach((s) => s.close());
      if (proc) proc.kill('SIGKILL');
      if (listener) listener.disconnect();
      if (raw) {
        await clearKeys();
        raw.disconnect();
      }
      fs.rmSync(dir, { recursive: true, force: true });
    });

    function client(event, payload) {
      const sock = io(url, { forceNew: true, transports: ['websocket'] });
      socks.push(sock);
      const c = { sock, all: [], id: null, code: null, state: null };
      sock.onAny((name, data) => {
        c.all.push([name, data]);
        if (name === 'state') c.state = data;
        if (name === 'joined') c.id = data.publicId;
        if (name === 'adminAuthOk') c.code = data.code;
      });
      sock.emit(event, payload);
      return c;
    }
    const events = (c, name) => c.all.filter(([n]) => n === name).map(([, data]) => data);

    // A game of `n` people, on its first question.
    async function game(n) {
      const host = client('admin:login', { username: 'host', password: 'hostpass1' });
      await until(() => host.code, 'the host');
      const code = host.code;
      const players = [];
      for (let i = 0; i < n; i++) {
        const playerId = 'secret-' + crypto.randomBytes(4).toString('hex');
        const p = client('player:join', { playerId, name: 'Player ' + i, code });
        players.push(Object.assign(p, { playerId, code }));
      }
      const screen = client('spectator:join', { code });
      await until(() => screen.state && screen.state.players.length === n, 'everyone in');
      players[0].sock.emit('host:setPickFirst', { on: true }); // not a host
      host.sock.emit('host:setPickFirst', { on: 'yes' }); // not true or false
      await sleep(150);
      assert.strictEqual(host.state.pickFirst, false);
      host.sock.emit('host:setPickFirst', { on: true });
      host.sock.emit('host:drawTeams');
      host.sock.emit('host:start');
      await until(() => [...players, screen, host].every((c) => c.state?.step === 'think'), 'on');
      const late = client('player:join', { playerId: 'late', name: 'Late', code });
      await until(() => late.state, 'the late joiner');
      const team = (t) =>
        players.filter((p) => screen.state.players.find((x) => x.id === p.id).team === t);
      return { host, screen, late, code, A: team('A'), B: team('B') };
    }

    test('nobody learns a pick, or a total that is not theirs', async () => {
      const { host, screen, late, A, B } = await game(9); // 5 and 4
      const { correct } = host.state.current;
      const other = (correct + 1) % 4;
      const everyone = [host, screen, late, ...A, ...B];

      // Team A: 1 of 5 right. Team B: 3 of 4 right.
      const choices = new Map([
        ...A.map((p, i) => [p, i === 0 ? correct : other]),
        ...B.map((p, i) => [p, i === 3 ? other : correct])
      ]);
      const send = (p, answer) => p.sock.emit('player:pick', { answer, question: 1 });
      send(A[0], other); // and changes it
      A[1].sock.emit('team:vote', { answer: other, question: 1 }); // too early
      B[0].sock.emit('host:startDiscussion', { question: 1 }); // not a host
      for (const [p, answer] of choices) if (p !== B[3]) send(p, answer);
      await until(() => screen.state.progress?.A.picked === 5, 'progress on the big screen');
      assert.deepStrictEqual(screen.state.progress, {
        A: { picked: 5, of: 5 },
        B: { picked: 3, of: 4 }
      });
      assert.deepStrictEqual(host.state.votes, { A: false, B: false });
      host.sock.emit('host:startDiscussion', { question: 7 }); // a click meant for another one
      await sleep(100);
      assert.strictEqual(host.state.step, 'think');

      // A refresh gives the pick back, to that player only.
      const { playerId, code } = B[0];
      const { name } = screen.state.players.find((p) => p.id === B[0].id);
      const again = client('player:join', { playerId, name, code });
      everyone.push(again);
      await until(() => again.state, 'back after a refresh');
      assert.strictEqual(events(again, 'joined')[0].pick, correct);

      send(B[3], choices.get(B[3]));
      await until(() => everyone.every((c) => c === B[0] || c.state.step === 'discuss'), 'talking');
      const totals = (right, wrong) => {
        const by = [0, 0, 0, 0];
        by[correct] = right;
        by[other] = wrong;
        return { total: right + wrong, by };
      };
      A.forEach((c) => assert.deepStrictEqual(c.state.counts, totals(1, 4)));
      [again, B[1]].forEach((c) => assert.deepStrictEqual(c.state.counts, totals(3, 1)));
      send(A[0], other); // too late
      await until(() => events(A[0], 'pick').some((m) => !m.saved), 'a refusal');

      // Up to here: totals in the own team, and no result for anyone.
      for (const c of everyone) {
        const own = A.includes(c) ? totals(1, 4) : B.includes(c) || c === again ? totals(3, 1) : 0;
        for (const s of events(c, 'state')) {
          assert.ok(!('first' in s));
          if ('counts' in s) assert.deepStrictEqual(s.counts, own);
        }
        // Everything sent about a pick is about the one this person made.
        for (const m of events(c, 'pick')) {
          if (!m.saved) assert.ok(!('answer' in m));
          else assert.ok(choices.has(c) && [choices.get(c), other].includes(m.answer));
        }
        for (const m of events(c, 'joined')) assert.ok(c === again || !('pick' in m));
      }

      host.sock.emit('host:reveal');
      await until(() => everyone.every((c) => c === B[0] || c.state.phase === 'reveal'), 'reveal');
      const exactA = { right: 1, of: 5, missing: false };
      const hiddenA = { fewer: true, of: 5, missing: false };
      const lineB = { right: 3, of: 4, missing: false };
      A.forEach((c) => assert.deepStrictEqual(c.state.first, { A: exactA, B: lineB }));
      for (const c of [again, B[1], host, screen, late])
        assert.deepStrictEqual(c.state.first, { A: hiddenA, B: lineB });

      // Nothing else in any message looks like a pick, and no secret id is there.
      const secrets = [...A, ...B].map((p) => p.playerId);
      for (const c of everyone)
        for (const [name, data] of c.all) {
          const text = JSON.stringify(data) || '';
          assert.ok(!/"picks"/.test(text), name);
          for (const id of secrets)
            assert.ok(!text.includes(id) || (name === 'joined' && data.playerId === id), name);
        }

      // The recap, after the match.
      host.sock.emit('host:endMatch');
      await until(() => screen.state.phase === 'gameover', 'the end');
      for (const c of [host, screen, A[0]]) {
        assert.ok(!('first' in c.state));
        assert.deepStrictEqual(Object.keys(c.state.history[0]).sort(), [
          'correct',
          'difficulty',
          'explanation',
          'number',
          'options',
          'results',
          'setName',
          'text',
          'topic',
          'votes'
        ]);
      }
      host.sock.emit('host:closeRoom');
    });

    test('nothing about picks in the logs, in saved files or in Redis', async () => {
      const saved = fs
        .readdirSync(dir)
        .map((f) => fs.readFileSync(path.join(dir, f), 'utf8'))
        .join('\n');
      const traces = /pick|\bcounts|progress|secret-|Player \d/i;
      assert.ok(logs.length > 0, 'there are logs to read');
      assert.doesNotMatch(logs, traces);
      assert.doesNotMatch(saved, traces);
      if (backend !== 'Redis') return;
      const text = relayed.map((b) => b.toString('latin1')).join('\n');
      assert.ok(text.includes('progress'), 'the host’s updates do pass through Redis');
      for (const word of ['counts', 'secret-']) assert.ok(!text.includes(word), word);
      for (const key of await raw.keys('*')) assert.match(key, /^quiz:/);
    });

    test('in a small team, the others get no line at all', async () => {
      const { host, screen, A, B } = await game(4); // 2 and 2
      const { correct } = host.state.current;
      for (const p of [...A, ...B]) p.sock.emit('player:pick', { answer: correct, question: 1 });
      await until(() => screen.state.step === 'discuss', 'talking');
      host.sock.emit('host:reveal');
      await until(() => [host, screen, A[0], B[0]].every((c) => c.state.phase === 'reveal'), 'end');
      const own = { right: 2, of: 2, missing: false };
      assert.deepStrictEqual(A[0].state.first, { A: own, B: null });
      assert.deepStrictEqual(B[0].state.first, { A: null, B: own });
      for (const c of [host, screen]) assert.deepStrictEqual(c.state.first, { A: null, B: null });
      host.sock.emit('host:closeRoom');
    });
  });
}
