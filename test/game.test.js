'use strict';

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const http = require('node:http');
const { io } = require('socket.io-client');

const ROOT = path.join(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Signing in hashes a password, which takes a while on a busy computer.
async function until(fn, timeoutMs = 5000) {
  const end = Date.now() + timeoutMs;
  while (!fn() && Date.now() < end) await sleep(20);
}

function waitPort(port, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + timeoutMs;
    const tick = () => {
      const req = http.get({ host: 'localhost', port, path: '/config' }, (res) => {
        res.resume();
        resolve();
      });
      req.on('error', () => {
        if (Date.now() > deadline) reject(new Error('server did not start'));
        else setTimeout(tick, 100);
      });
    };
    tick();
  });
}

const clients = []; // every socket opened, closed when its server stops

async function startServer(env = {}) {
  const port = 3000 + Math.floor(Math.random() * 5000);
  const dataFile = path.join(os.tmpdir(), `tq-test-${port}-${Date.now()}.json`);
  const adminsFile = path.join(os.tmpdir(), `tq-admins-${port}-${Date.now()}.json`);
  // Seed one admin so hosting works: username "host", password "hostpass1".
  // (scrypt hash computed here to avoid importing the module into the child env)
  const crypto = require('node:crypto');
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync('hostpass1', salt, 64).toString('hex');
  fs.writeFileSync(
    adminsFile,
    JSON.stringify([
      { username: 'host', salt, hash, createdAt: new Date().toISOString(), createdBy: 'test' }
    ])
  );
  const proc = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_FILE: dataFile,
      ADMINS_FILE: adminsFile,
      SUPER_ADMIN_USER: 'root',
      SUPER_ADMIN_PASSWORD: 'rootpass1',
      ...env
    },
    stdio: 'ignore'
  });
  await waitPort(port);
  return {
    port,
    url: `http://localhost:${port}`,
    adminsFile,
    stop() {
      // Also after a failed test: a client left open would reconnect for ever.
      clients.splice(0).forEach((sock) => sock.close());
      proc.kill('SIGKILL');
      try {
        fs.unlinkSync(dataFile);
      } catch {
        /* ignore */
      }
      try {
        fs.unlinkSync(adminsFile);
      } catch {
        /* ignore */
      }
    }
  };
}

function connect(url, extraHeaders) {
  const sock = io(url, { forceNew: true, transports: ['websocket'], extraHeaders });
  clients.push(sock);
  const st = { cur: null, code: null };
  sock.on('state', (s) => {
    st.cur = s;
  });
  sock.on('adminAuthOk', (payload) => {
    if (payload && payload.code) st.code = payload.code;
  });
  return { sock, st };
}

async function waitCode(st, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (st.code) return st.code;
    await sleep(15);
  }
  throw new Error('waitCode: no room code received');
}

async function waitFor(st, pred, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (st.cur && pred(st.cur)) return st.cur;
    await sleep(15);
  }
  throw new Error('waitFor: condition not met in time');
}

// Draw teams, start, and return {host, hostState, a, b, teamOf}
async function setupMatch(url, stackId) {
  const host = connect(url);
  host.sock.emit('admin:login', { username: 'host', password: 'hostpass1' });
  const code = await waitCode(host.st);
  const a = connect(url);
  const b = connect(url);
  a.sock.emit('player:join', { playerId: 'A-' + Math.random(), name: 'Alice', code });
  b.sock.emit('player:join', { playerId: 'B-' + Math.random(), name: 'Bob', code });
  await waitFor(host.st, (s) => s.players.length >= 2);
  // fresh room each time now, but keep the reset for safety
  host.sock.emit('host:reset');
  await waitFor(host.st, (s) => s.phase === 'login');
  if (stackId) {
    host.sock.emit('host:setStack', { stackId });
    await waitFor(host.st, (s) => s.stackId === stackId);
  }
  host.sock.emit('host:drawTeams');
  await waitFor(host.st, (s) => s.phase === 'ready');
  host.sock.emit('host:start');
  // Each client gets its own update, so wait for all three. The room is shared between
  // tests: until everyone has a team, this may still be the previous test's question.
  const started = (s) => s.phase === 'question' && s.players.every((p) => p.team);
  for (const { st } of [host, a, b]) await waitFor(st, started);
  return { host, a, b, code };
}

describe('game logic', () => {
  let server;
  before(async () => {
    server = await startServer();
  });
  after(() => server.stop());

  test('correct answer scores 1, wrong scores 0', async () => {
    const { host, a, b } = await setupMatch(server.url);
    const correct = host.st.cur.current.correct;
    const wrong = (correct + 1) % 4;
    // Alice is on A or B; figure out both teams by their own state
    const aTeam = a.st.cur.players.find((p) => p.name === 'Alice').team;
    a.sock.emit('team:vote', { answer: correct });
    b.sock.emit('team:vote', { answer: wrong });
    await waitFor(host.st, (s) => s.phase === 'reveal');
    const s = host.st.cur;
    assert.strictEqual(s.teams[aTeam].score, 1, 'correct team should have 1 point');
    const other = aTeam === 'A' ? 'B' : 'A';
    assert.strictEqual(s.teams[other].score, 0, 'wrong team should have 0 points');
    host.sock.close();
    a.sock.close();
    b.sock.close();
  });

  test('a team reaching the win score while ahead ends the game', async () => {
    const { host, a, b } = await setupMatch(server.url);
    const aTeam = a.st.cur.players.find((p) => p.name === 'Alice').team;
    for (let i = 0; i < 6 && host.st.cur.phase !== 'gameover'; i++) {
      const correct = host.st.cur.current.correct;
      a.sock.emit('team:vote', { answer: correct }); // Alice's team always right
      b.sock.emit('team:vote', { answer: (correct + 1) % 4 }); // other team always wrong
      await waitFor(host.st, (s) => s.phase === 'reveal' || s.phase === 'gameover');
      if (host.st.cur.phase === 'reveal') {
        host.sock.emit('host:next');
        await waitFor(host.st, (s) => s.phase === 'question' || s.phase === 'gameover');
      }
    }
    const s = host.st.cur;
    assert.strictEqual(s.phase, 'gameover');
    assert.strictEqual(s.winner, aTeam);
    assert.ok(s.teams[aTeam].score >= 3);
    host.sock.close();
    a.sock.close();
    b.sock.close();
  });

  test('a team vote locks after the first submission', async () => {
    const { host, a, b } = await setupMatch(server.url);
    const aTeam = a.st.cur.players.find((p) => p.name === 'Alice').team;
    const correct = host.st.cur.current.correct;
    a.sock.emit('team:vote', { answer: correct });
    await waitFor(host.st, (s) => s.votes[aTeam] === true);
    a.sock.emit('team:vote', { answer: (correct + 1) % 4 }); // should be ignored
    await sleep(150);
    // other team hasn't voted, so still in question phase and A's vote unchanged
    assert.strictEqual(host.st.cur.phase, 'question');
    host.sock.close();
    a.sock.close();
    b.sock.close();
  });

  test('players never receive the correct answer during a question', async () => {
    const { host, a, b } = await setupMatch(server.url);
    assert.strictEqual(typeof host.st.cur.current.correct, 'number', 'host sees correct');
    assert.strictEqual(typeof a.st.cur.current.correct, 'undefined', 'player must not see correct');
    assert.strictEqual(
      typeof a.st.cur.current.explanation,
      'undefined',
      'player must not see explanation early'
    );
    host.sock.close();
    a.sock.close();
    b.sock.close();
  });

  test('explanation is revealed to players after both vote', async () => {
    const { host, a, b } = await setupMatch(server.url);
    const correct = host.st.cur.current.correct;
    a.sock.emit('team:vote', { answer: correct });
    b.sock.emit('team:vote', { answer: correct });
    await waitFor(a.st, (s) => s.phase === 'reveal');
    assert.strictEqual(typeof a.st.cur.current.explanation, 'string');
    host.sock.close();
    a.sock.close();
    b.sock.close();
  });

  test('questions do not repeat until the set is exhausted', async () => {
    // ai-foundations is a smaller set; play through a full pass and check no early repeat
    const { host, a, b } = await setupMatch(server.url, 'ai-foundations');
    const total = host.st.cur.totalQuestions;
    const seen = new Set();
    seen.add(host.st.cur.current.text);
    let lastNum = host.st.cur.questionNumber;
    let repeatedBeforeExhaustion = false;
    for (let i = 1; i < total; i++) {
      host.sock.emit('host:next');
      await waitFor(host.st, (s) => s.questionNumber === lastNum + 1);
      lastNum++;
      await sleep(45); // stay under the per-socket rate limit (25 events/sec)
      const t = host.st.cur.current.text;
      if (seen.has(t)) {
        repeatedBeforeExhaustion = true;
        break;
      }
      seen.add(t);
    }
    assert.strictEqual(repeatedBeforeExhaustion, false, 'no repeats within one pass of the set');
    assert.strictEqual(seen.size, total);
    host.sock.close();
    a.sock.close();
    b.sock.close();
  });

  test('per-set history is independent', async () => {
    const s = await startServer();
    try {
      // play one question on advanced
      const m = await setupMatch(s.url, 'java-devops-advanced');
      m.host.sock.emit('host:next');
      await waitFor(m.host.st, (x) => x.phase === 'question');
      const stacks = m.host.st.cur.stacks;
      const adv = stacks.find((x) => x.id === 'java-devops-advanced').used;
      const core = stacks.find((x) => x.id === 'java-devops-core').used;
      assert.ok(adv >= 1, 'advanced history advanced');
      assert.strictEqual(core, 0, 'core history untouched');
      m.host.sock.close();
      m.a.sock.close();
      m.b.sock.close();
    } finally {
      s.stop();
    }
  });
  test('an invalid answer is ignored (no lock, no score)', async () => {
    const { host, a, b } = await setupMatch(server.url);
    const aTeam = a.st.cur.players.find((p) => p.name === 'Alice').team;
    a.sock.emit('team:vote', { answer: 9 }); // out of range
    a.sock.emit('team:vote', { answer: 'x' }); // wrong type
    await sleep(150);
    assert.strictEqual(
      host.st.cur.votes[aTeam],
      false,
      'team should not be locked by an invalid vote'
    );
    assert.strictEqual(host.st.cur.phase, 'question');
    host.sock.close();
    a.sock.close();
    b.sock.close();
  });

  test('player names are sanitized and length-capped', async () => {
    const host = connect(server.url);
    host.sock.emit('admin:login', { username: 'host', password: 'hostpass1' });
    const code = await waitCode(host.st);
    const p = connect(server.url);
    const dirty = 'Bad\u0000Name\n\t' + 'x'.repeat(50);
    p.sock.emit('player:join', { playerId: 'clean-' + Math.random(), name: dirty, code });
    await waitFor(host.st, (s) => s.players.some((pl) => pl.name.startsWith('BadName')));
    const pl = host.st.cur.players.find((x) => x.name.startsWith('BadName'));
    assert.ok(pl.name.length <= 24, 'name capped to 24 chars');
    // eslint-disable-next-line no-control-regex -- intentional: assert control chars are gone
    assert.ok(!/[\u0000-\u001F\u007F]/.test(pl.name), 'control chars stripped');
    host.sock.close();
    p.sock.close();
  });

  test('/healthz says ok, and nothing about games or accounts', async () => {
    const body = await new Promise((res) => {
      http.get(server.url + '/healthz', (r) => {
        let d = '';
        r.on('data', (c) => (d += c));
        r.on('end', () => res(JSON.parse(d)));
      });
    });
    assert.deepStrictEqual(body, { status: 'ok' });
  });
});

describe('admin & super-admin authentication', () => {
  let server;
  before(async () => {
    server = await startServer();
  });
  after(() => server.stop());

  test('/config advertises whether the super panel is enabled', async () => {
    const cfg = await new Promise((res) => {
      http.get(server.url + '/config', (r) => {
        let d = '';
        r.on('data', (c) => (d += c));
        r.on('end', () => res(JSON.parse(d)));
      });
    });
    assert.strictEqual(cfg.superEnabled, true);
  });

  test('wrong admin credentials are rejected and grant no control', async () => {
    const host = connect(server.url);
    let ok = false,
      err = null;
    host.sock.on('adminAuthOk', () => {
      ok = true;
    });
    host.sock.on('adminAuthError', (e) => {
      err = e;
    });
    host.sock.emit('admin:login', { username: 'host', password: 'nope' });
    await until(() => ok || err);
    assert.strictEqual(ok, false);
    assert.ok(err, 'should receive adminAuthError');
    host.sock.emit('host:start');
    await sleep(200);
    assert.notStrictEqual(host.st.cur && host.st.cur.phase, 'question');
    host.sock.close();
  });

  test('correct admin credentials are accepted and open a room', async () => {
    const host = connect(server.url);
    let code = null;
    host.sock.on('adminAuthOk', (p) => {
      code = p && p.code;
    });
    host.sock.emit('admin:login', { username: 'host', password: 'hostpass1' });
    await until(() => code);
    assert.match(String(code), /^\d{4}$/);
    host.sock.close();
  });

  test('logging in twice as the same admin resumes the same room', async () => {
    const h1 = connect(server.url);
    let c1 = null;
    h1.sock.on('adminAuthOk', (p) => (c1 = p && p.code));
    h1.sock.emit('admin:login', { username: 'host', password: 'hostpass1' });
    await until(() => c1);
    const h2 = connect(server.url);
    let c2 = null;
    h2.sock.on('adminAuthOk', (p) => (c2 = p && p.code));
    h2.sock.emit('admin:login', { username: 'host', password: 'hostpass1' });
    await until(() => c2);
    assert.strictEqual(c1, c2, 'same admin gets the same room, not a new one');
    h1.sock.close();
    h2.sock.close();
  });

  test('super-admin can create an admin who can then host', async () => {
    const su = connect(server.url);
    let state = null;
    su.sock.on('superState', (s2) => (state = s2));
    su.sock.emit('super:login', { username: 'root', password: 'rootpass1' });
    await until(() => state);
    assert.ok(state, 'super login returns state');
    su.sock.emit('super:createAdmin', { username: 'pippo', password: 'pippopw1' });
    await until(() => state.admins.some((a) => a.username === 'pippo'));
    assert.ok(
      state.admins.some((a) => a.username === 'pippo'),
      'pippo now exists'
    );
    // pippo can host
    const p = connect(server.url);
    let code = null;
    p.sock.on('adminAuthOk', (x) => (code = x && x.code));
    p.sock.emit('admin:login', { username: 'pippo', password: 'pippopw1' });
    await until(() => code);
    assert.match(String(code), /^\d{4}$/);
    su.sock.close();
    p.sock.close();
  });

  test('wrong super-admin credentials are rejected', async () => {
    const su = connect(server.url);
    let ok = false,
      err = null;
    su.sock.on('superAuthOk', () => (ok = true));
    su.sock.on('superAuthError', (e) => (err = e));
    su.sock.emit('super:login', { username: 'root', password: 'wrong' });
    await until(() => ok || err);
    assert.strictEqual(ok, false);
    assert.ok(err);
    su.sock.close();
  });

  test('admin:login issues a session token; admin:resume uses it without a password', async () => {
    const h1 = connect(server.url);
    let token = null,
      code1 = null;
    h1.sock.on('adminAuthOk', (p) => {
      token = p && p.token;
      code1 = p && p.code;
    });
    h1.sock.emit('admin:login', { username: 'host', password: 'hostpass1' });
    await until(() => token);
    assert.ok(token, 'login returns a session token');
    h1.sock.close();

    const h2 = connect(server.url);
    let code2 = null;
    h2.sock.on('adminAuthOk', (p) => (code2 = p && p.code));
    h2.sock.emit('admin:resume', { token });
    await until(() => code2);
    assert.strictEqual(code2, code1, 'resume reopens the same room, no password sent');
    h2.sock.close();
  });

  test('admin:resume rejects an unknown/garbage token', async () => {
    const h = connect(server.url);
    let err = null;
    h.sock.on('adminAuthError', (e) => (err = e));
    h.sock.emit('admin:resume', { token: 'not-a-real-token' });
    await until(() => err);
    assert.ok(err, 'garbage token is rejected');
    h.sock.close();
  });

  test('admin:logout revokes the token so a later resume fails', async () => {
    const h1 = connect(server.url);
    let token = null;
    h1.sock.on('adminAuthOk', (p) => (token = p && p.token));
    h1.sock.emit('admin:login', { username: 'host', password: 'hostpass1' });
    await until(() => token);
    assert.ok(token);
    h1.sock.emit('admin:logout');
    await sleep(200);
    h1.sock.close();

    const h2 = connect(server.url);
    let ok = false,
      err = null;
    h2.sock.on('adminAuthOk', () => (ok = true));
    h2.sock.on('adminAuthError', (e) => (err = e));
    h2.sock.emit('admin:resume', { token });
    await until(() => ok || err);
    assert.strictEqual(ok, false);
    assert.ok(err, 'revoked token no longer resumes a session');
    h2.sock.close();
  });

  test('super:login issues a token; super:resume uses it without a password', async () => {
    const su1 = connect(server.url);
    let token = null;
    su1.sock.on('superAuthOk', (p) => (token = p && p.token));
    su1.sock.emit('super:login', { username: 'root', password: 'rootpass1' });
    await until(() => token);
    assert.ok(token);
    su1.sock.close();

    const su2 = connect(server.url);
    let ok = false;
    su2.sock.on('superAuthOk', () => (ok = true));
    su2.sock.emit('super:resume', { token });
    await until(() => ok);
    assert.strictEqual(ok, true);
    su2.sock.close();
  });

  test('super:logout revokes the token', async () => {
    const su1 = connect(server.url);
    let token = null;
    su1.sock.on('superAuthOk', (p) => (token = p && p.token));
    su1.sock.emit('super:login', { username: 'root', password: 'rootpass1' });
    await until(() => token);
    su1.sock.emit('super:logout');
    await sleep(200);
    su1.sock.close();

    const su2 = connect(server.url);
    let ok = false,
      err = null;
    su2.sock.on('superAuthOk', () => (ok = true));
    su2.sock.on('superAuthError', (e) => (err = e));
    su2.sock.emit('super:resume', { token });
    await until(() => ok || err);
    assert.strictEqual(ok, false);
    assert.ok(err);
    su2.sock.close();
  });
});

describe('login throttling (v1.9.0)', () => {
  let server;
  before(async () => {
    server = await startServer();
  });
  after(() => server.stop());

  test('blocks further attempts from the same IP after repeated failures', async () => {
    // src/loginThrottle.js blocks after 8 failed attempts in the window.
    for (let i = 0; i < 8; i++) {
      const s = connect(server.url);
      let refused = false;
      s.sock.on('adminAuthError', () => (refused = true));
      s.sock.emit('admin:login', { username: 'host', password: 'wrong' });
      await until(() => refused);
      s.sock.close();
    }
    // Even correct credentials are now rejected — the block is per-IP, not per-account.
    const s = connect(server.url);
    let ok = false,
      err = null;
    s.sock.on('adminAuthOk', () => (ok = true));
    s.sock.on('adminAuthError', (e) => (err = e));
    s.sock.emit('admin:login', { username: 'host', password: 'hostpass1' });
    await until(() => ok || err);
    assert.strictEqual(ok, false);
    assert.ok(
      err && /too many attempts/i.test(err.reason || ''),
      'blocked with a throttle message'
    );
    s.sock.close();
  });
});

describe('spectator view (v1.10.0)', () => {
  let server;
  before(async () => {
    server = await startServer();
  });
  after(() => server.stop());

  test('spectator joins with a code, is not in the roster, and never sees the answer', async () => {
    const host = connect(server.url);
    host.sock.emit('admin:login', { username: 'host', password: 'hostpass1' });
    const code = await waitCode(host.st);

    const p = connect(server.url);
    p.sock.emit('player:join', { playerId: 'p-' + Math.random(), name: 'Alice', code });
    await waitFor(host.st, (s) => s.players.length >= 1);

    const spec = connect(server.url);
    let spectating = null;
    spec.sock.on('spectating', (x) => (spectating = x));
    spec.sock.emit('spectator:join', { code });
    await waitFor(spec.st, (s) => !!s);
    assert.ok(spectating && spectating.code === code, 'spectating ack with the code');
    assert.strictEqual(
      spec.st.cur.players.length,
      1,
      'roster contains only the real player, not the spectator'
    );

    // Move to a live question: the spectator state must not carry the answer.
    const p2 = connect(server.url);
    p2.sock.emit('player:join', { playerId: 'q-' + Math.random(), name: 'Bob', code });
    await waitFor(host.st, (s) => s.players.length >= 2);
    host.sock.emit('host:drawTeams');
    await waitFor(host.st, (s) => s.phase === 'ready');
    host.sock.emit('host:start');
    await waitFor(spec.st, (s) => s.phase === 'question');
    assert.strictEqual(spec.st.cur.current.correct, undefined, 'no answer before reveal');
    assert.strictEqual(spec.st.cur.players.length, 2, 'still only the two real players');

    host.sock.close();
    p.sock.close();
    p2.sock.close();
    spec.sock.close();
  });

  test('spectator with a wrong code is rejected', async () => {
    const spec = connect(server.url);
    let err = null;
    spec.sock.on('spectateError', (e) => (err = e));
    spec.sock.emit('spectator:join', { code: '0000' });
    await until(() => err);
    assert.ok(err && err.badCode, 'bad code rejected');
    spec.sock.close();
  });
});

describe('spectator password gate (v1.10.0)', () => {
  let server;
  before(async () => {
    server = await startServer({ SHARED_PASSWORD: 'roompass' });
  });
  after(() => server.stop());

  test('when a shared password is set, spectators must supply it too', async () => {
    const host = connect(server.url);
    host.sock.emit('admin:login', { username: 'host', password: 'hostpass1' });
    const code = await waitCode(host.st);

    const bad = connect(server.url);
    let err = null;
    bad.sock.on('spectateError', (e) => (err = e));
    bad.sock.emit('spectator:join', { code });
    await until(() => err);
    assert.ok(err, 'missing password rejected');
    bad.sock.close();

    const ok = connect(server.url);
    let spectating = null;
    ok.sock.on('spectating', (x) => (spectating = x));
    ok.sock.emit('spectator:join', { code, password: 'roompass' });
    await until(() => spectating);
    assert.ok(spectating, 'correct password admits the spectator');
    ok.sock.close();
    host.sock.close();
  });
});

describe('login throttling behind a load balancer (v1.13.2)', () => {
  let server;
  before(async () => {
    server = await startServer();
  });
  after(() => server.stop());

  // An ALB appends the real peer to X-Forwarded-For and passes everything else
  // through: a client can send any X-Real-IP and any X-Forwarded-For prefix.
  const viaAlb = () => {
    const fake = () =>
      Array.from({ length: 4 }, () => Math.floor(Math.random() * 250) + 1).join('.');
    return { 'x-real-ip': fake(), 'x-forwarded-for': fake() + ', 203.0.113.50' };
  };

  test('a new spoofed X-Real-IP per attempt does not escape the block', async () => {
    for (let i = 0; i < 8; i++) {
      const s = connect(server.url, viaAlb());
      let refused = false;
      s.sock.on('adminAuthError', () => (refused = true));
      s.sock.emit('admin:login', { username: 'host', password: 'wrong' });
      await until(() => refused);
      s.sock.close();
    }
    const s = connect(server.url, viaAlb());
    let ok = false,
      err = null;
    s.sock.on('adminAuthOk', () => (ok = true));
    s.sock.on('adminAuthError', (e) => (err = e));
    s.sock.emit('admin:login', { username: 'host', password: 'hostpass1' });
    await until(() => ok || err);
    assert.strictEqual(ok, false);
    assert.ok(err && /too many attempts/i.test(err.reason || ''), 'still blocked');
    s.sock.close();
  });

  test('another real client behind the same balancer is not affected', async () => {
    const s = connect(server.url, { 'x-forwarded-for': '203.0.113.51' });
    let ok = false;
    s.sock.on('adminAuthOk', () => (ok = true));
    s.sock.emit('admin:login', { username: 'host', password: 'hostpass1' });
    await until(() => ok);
    assert.strictEqual(ok, true);
    s.sock.close();
  });
});

describe('room password throttling (v1.13.2)', () => {
  let server;
  before(async () => {
    server = await startServer({ SHARED_PASSWORD: 'roompass' });
  });
  after(() => server.stop());

  test('repeated wrong room passwords block the IP, but not the host login', async () => {
    const host = connect(server.url);
    host.sock.emit('admin:login', { username: 'host', password: 'hostpass1' });
    const code = await waitCode(host.st);

    // 30 wrong attempts from one IP, spread over sockets (each socket is rate limited).
    for (let i = 0; i < 3; i++) {
      const s = connect(server.url);
      let refused = 0;
      s.sock.on('joinError', () => refused++);
      for (let j = 0; j < 10; j++) {
        s.sock.emit('player:join', {
          playerId: 'g-' + i + '-' + j,
          name: 'Guess',
          password: 'nope' + j,
          code
        });
      }
      await until(() => refused === 10);
      s.sock.close();
    }
    const late = connect(server.url);
    let err = null,
      joined = false;
    late.sock.on('joinError', (e) => (err = e));
    late.sock.on('joined', () => (joined = true));
    late.sock.emit('player:join', { playerId: 'late', name: 'Late', password: 'roompass', code });
    await until(() => joined || err);
    assert.strictEqual(joined, false);
    assert.ok(err && /too many attempts/i.test(err.reason || ''), 'room password throttled');
    late.sock.close();

    // The admin login throttle is separate: the host can still sign in from this IP.
    const again = connect(server.url);
    let ok = false;
    again.sock.on('adminAuthOk', () => (ok = true));
    again.sock.emit('admin:login', { username: 'host', password: 'hostpass1' });
    await until(() => ok);
    assert.strictEqual(ok, true, 'host login unaffected');
    again.sock.close();
    host.sock.close();
  });
});

describe('host-configurable win score (v1.13.0)', () => {
  let server;
  before(async () => {
    server = await startServer();
  });
  after(() => server.stop());

  test('only the host can change the target; a player emitting host:setWinScore changes nothing', async () => {
    const host = connect(server.url);
    host.sock.emit('admin:login', { username: 'host', password: 'hostpass1' });
    const code = await waitCode(host.st);
    const p = connect(server.url);
    try {
      p.sock.emit('player:join', { playerId: 'p-' + Math.random(), name: 'Alice', code });
      await waitFor(host.st, (s) => s.players.length >= 1);

      host.sock.emit('host:setWinScore', { score: 5 });
      await waitFor(p.st, (s) => s.winScore === 5);

      p.sock.emit('host:setWinScore', { score: 1 });
      await sleep(300);
      assert.strictEqual(host.st.cur.winScore, 5, 'player must not change the target');
      assert.strictEqual(p.st.cur.winScore, 5);
    } finally {
      host.sock.close();
      p.sock.close();
    }
  });

  test('the target is locked during a match: hostError, and it still decides the game', async () => {
    // Same admin login resumes the same room, so the target may carry over from
    // an earlier test: read it rather than assume the default.
    const { host, a, b } = await setupMatch(server.url);
    try {
      const target = host.st.cur.winScore;
      assert.ok(target > 1, 'precondition: one point must not win');
      let err = null;
      host.sock.on('hostError', (e) => (err = e));
      host.sock.emit('host:setWinScore', { score: 1 });
      await until(() => err);
      assert.ok(err && /before the match starts/.test(err.reason), 'hostError sent');
      assert.strictEqual(host.st.cur.winScore, target);

      // One point would win with a target of 1; with the real target the match goes on.
      const correct = host.st.cur.current.correct;
      a.sock.emit('team:vote', { answer: correct });
      b.sock.emit('team:vote', { answer: (correct + 1) % 4 });
      await waitFor(host.st, (s) => s.phase === 'reveal' || s.phase === 'gameover');
      assert.strictEqual(host.st.cur.phase, 'reveal');
    } finally {
      host.sock.close();
      a.sock.close();
      b.sock.close();
    }
  });
});
