'use strict';

// Shared-state backends against a REAL Redis.
//
// These tests are SKIPPED unless REDIS_TEST_URL is set, so `npm test` still
// passes on a laptop or in CI with no Redis running. To run them:
//
//   redis-server --daemonize yes --port 6379
//   REDIS_TEST_URL=redis://127.0.0.1:6379 npm test
//
// What matters here is the property that makes multi-replica correct: a write
// on one "replica" (module instance) becomes visible to another, and concurrent
// writes merge instead of clobbering each other.

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

const URL = process.env.REDIS_TEST_URL || '';
const skip = URL ? false : 'set REDIS_TEST_URL to run the Redis backend tests';

// Each backend module reads REDIS_URL at require() time, so we set it and load
// fresh module instances — two of them stand in for two replicas.
function freshModules(prefix) {
  for (const k of Object.keys(require.cache)) {
    if (k.includes(path.sep + 'src' + path.sep) || k.endsWith(path.sep + 'store.js')) {
      delete require.cache[k];
    }
  }
  process.env.REDIS_URL = URL;
  process.env.ADMINS_FILE = '/tmp/team-quiz-test-' + prefix + '/admins.json';
  process.env.DATA_FILE = '/tmp/team-quiz-test-' + prefix + '/state.json';
  return {
    store: require('../store'),
    admins: require('../src/admins'),
    redis: require('../src/redis')
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(fn, what) {
  const end = Date.now() + 5000;
  while (Date.now() < end) {
    if (fn()) return;
    await sleep(10);
  }
  assert.fail('timed out: ' + what);
}

test('redis backend: shared state across replicas', { skip }, async (t) => {
  const Redis = require('ioredis');
  const raw = new Redis(URL);
  await raw.del('quiz:admins');
  const keys = await raw.keys('quiz:used:*');
  if (keys.length) await raw.del(...keys);

  const A = freshModules('a');
  await A.store.init();
  await A.admins.init();

  const B = freshModules('b');
  await B.store.init();
  await B.admins.init();

  t.after(async () => {
    await A.redis.quit();
    await B.redis.quit();
    raw.disconnect();
    delete process.env.REDIS_URL;
  });

  await t.test('an admin created on replica A can log in on replica B', async () => {
    assert.equal(A.admins.create('alice', 'password123', 'super').ok, true);
    await until(() => B.admins.verify('alice', 'password123'), 'B must accept the password');
    assert.equal(B.admins.verify('alice', 'wrong-password'), false);
    assert.ok(
      B.admins.list().some((a) => a.username === 'alice'),
      'B must list the admin'
    );
  });

  await t.test('removing an admin on B revokes them on A', async () => {
    assert.equal(B.admins.remove('alice').ok, true);
    await until(() => !A.admins.verify('alice', 'password123'), 'A must no longer accept them');
  });

  await t.test('a password reset on A takes effect on B', async () => {
    A.admins.create('bob', 'password123', 'super');
    await until(() => B.admins.verify('bob', 'password123'), 'B must accept the password');
    A.admins.setPassword('bob', 'newpassword456');
    await until(() => B.admins.verify('bob', 'newpassword456'), 'B must accept the new password');
    assert.equal(B.admins.verify('bob', 'password123'), false, 'B must reject the old one');
  });

  await t.test('used questions written on A are visible on B', async () => {
    A.store.markUsed('linux-cli', 'q001');
    await until(() => B.store.getUsed('linux-cli').length, 'B sees the question');
    assert.deepEqual(B.store.getUsed('linux-cli'), ['q001']);
  });

  await t.test('concurrent writes MERGE — no replica clobbers the other', async () => {
    // The whole point of using SADD instead of read-modify-write: both survive.
    A.store.markUsed('git-workflow', 'q010');
    B.store.markUsed('git-workflow', 'q020');
    const both = (server) => server.store.getUsed('git-workflow').length === 2;
    await until(() => both(A) && both(B), 'both writes on both servers');
    const onA = A.store.getUsed('git-workflow').sort();
    const onB = B.store.getUsed('git-workflow').sort();
    assert.deepEqual(onA, ['q010', 'q020'], 'A must see both writes');
    assert.deepEqual(onB, ['q010', 'q020'], 'B must see both writes');
  });

  await t.test('resetUsed on A clears the set for B too', async () => {
    A.store.resetUsed('git-workflow');
    await until(() => !B.store.getUsed('git-workflow').length, 'cleared on B');
  });

  await t.test('resetUsed with ids clears only those, on both', async () => {
    ['m1', 'm2', 'p1'].forEach((id) => A.store.markUsed('partial', id));
    await until(() => B.store.getUsed('partial').length === 3, 'B sees all three');
    B.store.resetUsed('partial', ['m1', 'm2']);
    assert.deepEqual(B.store.getUsed('partial'), ['p1'], 'at once on B');
    await until(() => A.store.getUsed('partial').join() === 'p1', 'A follows');
    assert.deepEqual(await raw.smembers('quiz:used:partial'), ['p1']);
  });

  await t.test('two servers sharing a set: no repeats in either match', async () => {
    // Loaded with A and B's modules, so each engine has its own server's store.
    const { GameEngine } = require('../src/game');
    const questions = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'p1', 'p2'].map((id) => ({
      id,
      topic: 'T',
      text: id,
      options: ['a', 'b', 'c', 'd'],
      correct: 0,
      difficulty: id[0] === 'm' ? 'medium' : 'pro'
    }));
    const start = ({ store }) => {
      const sets = { shared: { id: 'shared', name: 'Shared', description: '', questions } };
      const e = new GameEngine({ sets, order: ['shared'], store, timerSeconds: 0 });
      e.setDifficulty(['medium']);
      e.join('a', 'Alice');
      e.join('b', 'Bob');
      e.drawTeams();
      e.start();
      return e;
    };
    A.store.markUsed('shared', 'p1');
    await until(() => B.store.getUsed('shared').includes('p1'), 'B sees the pro question');
    const [one, two] = [start(A), start(B)];
    const seen = [[one.game.current.id], [two.game.current.id]];
    // Twelve draws from six questions: the shared history runs out on the way.
    for (let i = 1; i < 6; i++) {
      one.next();
      two.next();
      seen[0].push(one.game.current.id);
      seen[1].push(two.game.current.id);
      await sleep(5); // let the servers interleave
    }
    assert.equal(new Set(seen[0]).size, 6, 'match on A: ' + seen[0]);
    assert.equal(new Set(seen[1]).size, 6, 'match on B: ' + seen[1]);
    const members = await raw.smembers('quiz:used:shared');
    assert.ok(members.includes('p1'), 'the pro history survives the medium one running out');
  });
});
