'use strict';

// Regression tests for the Dec 2026 security review:
//  - super-admin removing / resetting an admin must end that admin's sessions
//  - wrong room codes / shared passwords are throttled per IP (no enumeration)

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const http = require('node:http');
const crypto = require('node:crypto');
const { io } = require('socket.io-client');

const ROOT = path.join(__dirname, '..');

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

async function startServer(env = {}) {
  const port = 3000 + Math.floor(Math.random() * 5000);
  const adminsFile = path.join(os.tmpdir(), `tq-sec-admins-${port}-${Date.now()}.json`);
  const dataFile = path.join(os.tmpdir(), `tq-sec-data-${port}-${Date.now()}.json`);
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync('hostpass1', salt, 64).toString('hex');
  fs.writeFileSync(
    adminsFile,
    JSON.stringify([{ username: 'host', salt, hash, createdAt: new Date().toISOString() }])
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
    url: `http://localhost:${port}`,
    stop() {
      proc.kill('SIGKILL');
      for (const f of [adminsFile, dataFile]) {
        try {
          fs.unlinkSync(f);
        } catch {
          /* ignore */
        }
      }
    }
  };
}

const sockets = [];
function connect(url) {
  const s = io(url, { forceNew: true, transports: ['websocket'] });
  sockets.push(s);
  return s;
}

function once(sock, ...events) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout waiting for ' + events)), 3000);
    for (const ev of events) {
      sock.once(ev, (payload) => {
        clearTimeout(t);
        resolve({ ev, payload });
      });
    }
  });
}

async function adminLogin(url) {
  const s = connect(url);
  s.emit('admin:login', { username: 'host', password: 'hostpass1' });
  const { ev, payload } = await once(s, 'adminAuthOk', 'adminAuthError');
  assert.strictEqual(ev, 'adminAuthOk');
  return { sock: s, token: payload.token, code: payload.code };
}

async function superLogin(url) {
  const s = connect(url);
  s.emit('super:login', { username: 'root', password: 'rootpass1' });
  const { ev } = await once(s, 'superAuthOk', 'superAuthError');
  assert.strictEqual(ev, 'superAuthOk');
  return s;
}

async function resume(url, token) {
  const s = connect(url);
  s.emit('admin:resume', { token });
  return (await once(s, 'adminAuthOk', 'adminAuthError')).ev;
}

describe('admin session revocation', () => {
  let server;
  before(async () => {
    server = await startServer();
  });
  after(() => {
    sockets.forEach((s) => s.close());
    server.stop();
  });

  test('super reset-password kicks the live admin socket and kills the old token', async () => {
    const admin = await adminLogin(server.url);
    const sup = await superLogin(server.url);
    const kicked = once(admin.sock, 'adminAuthError');
    sup.emit('super:resetPassword', { username: 'host', password: 'newpass12' });
    await kicked;
    // the kicked socket can no longer drive the game
    admin.sock.emit('host:reset');
    assert.strictEqual(await resume(server.url, admin.token), 'adminAuthError');
    // restore the original password for the next test
    sup.emit('super:resetPassword', { username: 'host', password: 'hostpass1' });
    await once(sup, 'superState');
  });

  test('super remove-admin invalidates the removed admin token', async () => {
    const admin = await adminLogin(server.url);
    const sup = await superLogin(server.url);
    sup.emit('super:removeAdmin', { username: 'host' });
    await once(admin.sock, 'adminAuthError');
    assert.strictEqual(await resume(server.url, admin.token), 'adminAuthError');
  });
});

describe('join throttling', () => {
  let server;
  before(async () => {
    server = await startServer({ JOIN_MAX_FAILURES: '5' });
  });
  after(() => {
    sockets.forEach((s) => s.close());
    server.stop();
  });

  test('wrong room codes block the IP before the code space can be enumerated', async () => {
    const { code } = await adminLogin(server.url);
    const bad = code === '1000' ? '1001' : '1000';
    const p = connect(server.url);
    for (let i = 0; i < 5; i++) {
      p.emit('player:join', { playerId: 'p1', name: 'Eve', code: bad });
      const { payload } = await once(p, 'joinError');
      assert.ok(payload.badCode);
    }
    // now even the right code is refused from this IP
    p.emit('player:join', { playerId: 'p1', name: 'Eve', code });
    const { payload } = await once(p, 'joinError', 'joined');
    assert.match(payload.reason, /Too many attempts/);
    // and spectating is covered by the same throttle
    p.emit('spectator:join', { code });
    const sp = await once(p, 'spectateError', 'spectating');
    assert.strictEqual(sp.ev, 'spectateError');
  });
});
