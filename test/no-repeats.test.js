'use strict';
// Which question comes next: no repeats within a match while others are left,
// never the same one twice in a row, and only the tier that ran out starts over.
// Draws are random, so every rule is checked over many matches.

const { test, describe, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { GameEngine } = require('../src/game');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tq-no-repeats-'));
process.env.DATA_FILE = path.join(dir, 'state.json');
delete process.env.REDIS_URL;
const fileStore = require('../store');

const ROUNDS = 200;

function makeSet(id, counts) {
  const questions = [];
  for (const [difficulty, n] of Object.entries(counts)) {
    for (let i = 1; i <= n; i++) {
      questions.push({
        id: difficulty + i, // the same ids in every set, as in real files
        topic: 'T',
        text: id + ' ' + difficulty + i,
        options: ['a', 'b', 'c', 'd'],
        correct: 0,
        difficulty
      });
    }
  }
  return { id, name: id, description: '', questions };
}

function memStore() {
  const m = {};
  return {
    getUsed: (id) => m[id] || [],
    markUsed: (id, q) => (m[id] = [...new Set([...(m[id] || []), q])]),
    resetUsed: (id, ids) => (m[id] = ids ? (m[id] || []).filter((q) => !ids.includes(q)) : [])
  };
}

function engine(store = memStore()) {
  const sets = {
    one: makeSet('one', { medium: 6, hard: 4, pro: 2 }),
    two: makeSet('two', { medium: 5, hard: 5 })
  };
  const e = new GameEngine({ sets, order: ['one', 'two'], store, timerSeconds: 0 });
  e.join('a', 'Alice');
  e.join('b', 'Bob');
  e.drawTeams();
  return e;
}

const text = (e) => e.game.current.text;
function draw(e, n) {
  const seen = [];
  for (let i = 0; i < n; i++) {
    e.next();
    seen.push(text(e));
  }
  return seen;
}
function start(e) {
  assert.ok(e.start().ok);
  return [text(e)];
}
const noRepeats = (seen, what) =>
  assert.strictEqual(new Set(seen).size, seen.length, what + ': ' + seen.join(', '));
const notInARow = (seen, what) =>
  seen.forEach((q, i) => assert.notStrictEqual(q, seen[i - 1], what + ': ' + seen.join(', ')));
const many = (fn) => {
  for (let i = 0; i < ROUNDS; i++) fn();
};

describe('no repeated questions', () => {
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('the set runs out mid-match: the match goes on without repeats', () => {
    many(() => {
      const store = memStore();
      // 9 of 12 used by earlier matches
      const ids = makeSet('one', { medium: 6, hard: 3 }).questions.map((q) => q.id);
      ids.forEach((id) => store.markUsed('one', id));
      const e = engine(store);
      const seen = [...start(e), ...draw(e, 11)];
      noRepeats(seen, 'one match, all 12');
      assert.deepStrictEqual(
        seen.slice(0, 3).sort(),
        ['one hard4', 'one pro1', 'one pro2'],
        'questions never asked before come first'
      );
    });
  });

  test('a match longer than the set: full rounds, never twice in a row', () => {
    many(() => {
      const e = engine();
      e.setDifficulty(['pro', 'hard']);
      const seen = [...start(e), ...draw(e, 17)];
      for (let i = 0; i < 18; i += 6) noRepeats(seen.slice(i, i + 6), 'round');
      notInARow(seen, 'match');
    });
  });

  test('only the tier that ran out starts over', () => {
    const e = engine();
    e.setDifficulty(['medium', 'hard']);
    start(e);
    draw(e, 9);
    e.setDifficulty(['pro']);
    draw(e, 2);
    assert.strictEqual(e.store.getUsed('one').length, 12);
    draw(e, 1); // pro starts over
    const used = e.store.getUsed('one');
    assert.strictEqual(used.filter((id) => id.startsWith('pro')).length, 1);
    assert.strictEqual(used.length, 11, 'medium and hard keep their history');
  });

  test('changing difficulty mid-match, back and forth', () => {
    many(() => {
      const store = memStore();
      // Medium was used up earlier, so it runs out as soon as it is chosen.
      makeSet('one', { medium: 6 }).questions.forEach((q) => store.markUsed('one', q.id));
      const e = engine(store);
      e.setDifficulty(['pro']);
      const seen = [...start(e), ...draw(e, 1)];
      e.setDifficulty(['medium', 'pro']);
      seen.push(...draw(e, 3));
      e.setDifficulty(['medium', 'hard', 'pro']);
      seen.push(...draw(e, 7));
      noRepeats(seen, 'all 12 across three choices');
    });
  });

  test('changing set mid-match and coming back', () => {
    many(() => {
      const store = memStore();
      const e = engine(store);
      e.setDifficulty(['hard']);
      const seen = [...start(e), ...draw(e, 1)];
      e.setStack('two'); // same ids, other questions
      seen.push(...draw(e, 5));
      store.resetUsed('one'); // another game on this server cleared it
      e.setStack('one');
      seen.push(...draw(e, 2));
      noRepeats(seen, 'one, two, one');
      notInARow([...seen, ...draw(e, 6)], 'and onwards');
    });
  });

  test('"Reset question history" mid-match does not bring back its questions', () => {
    many(() => {
      const e = engine();
      const seen = start(e);
      for (let i = 0; i < 11; i++) {
        e.resetHistory();
        seen.push(...draw(e, 1));
      }
      noRepeats(seen, 'reset before every question');
    });
  });

  test('"Play again" and "New match" never open with the question just asked', () => {
    many(() => {
      const e = engine();
      e.setDifficulty(['pro']);
      const seen = [...start(e), ...draw(e, 1)];
      e.endMatch();
      seen.push(...start(e), ...draw(e, 1));
      e.endMatch();
      e.resetMatch();
      e.drawTeams();
      seen.push(...start(e), ...draw(e, 1));
      notInARow(seen, 'three matches in a row');
      for (let i = 0; i < 6; i += 2) noRepeats(seen.slice(i, i + 2), 'each match');
    });
  });

  test('"Play again" carries on with questions not used yet', () => {
    many(() => {
      const e = engine();
      const seen = [...start(e), ...draw(e, 5)];
      e.endMatch();
      seen.push(...start(e), ...draw(e, 5));
      noRepeats(seen, 'two matches of six, set of 12');
    });
  });

  test('a single question is the only case that repeats at once', () => {
    const only = makeSet('only', { pro: 1 });
    const store = memStore();
    const e = new GameEngine({ sets: { only }, order: ['only'], store, timerSeconds: 0 });
    e.join('a', 'Alice');
    e.join('b', 'Bob');
    e.drawTeams();
    start(e);
    assert.deepStrictEqual(draw(e, 2), ['only pro1', 'only pro1']);
  });

  test('file storage: a partial reset is saved, and the match has no repeats', () => {
    const e = engine(fileStore);
    ['pro1', 'pro2'].forEach((id) => fileStore.markUsed('one', id));
    e.setDifficulty(['medium']);
    ['medium1', 'medium2', 'medium3', 'medium4'].forEach((id) => fileStore.markUsed('one', id));
    noRepeats([...start(e), ...draw(e, 5)], 'one match');
    const saved = JSON.parse(fs.readFileSync(process.env.DATA_FILE, 'utf8')).usedByStack.one;
    assert.ok(saved.includes('pro1') && saved.includes('pro2'), 'pro history kept');
    assert.strictEqual(saved.filter((id) => id.startsWith('medium')).length, 4);
  });
});
