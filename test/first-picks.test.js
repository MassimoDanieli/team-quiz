'use strict';
// First picks: everyone picks alone, then the team sees totals and talks.
// The rules only, without a network. See first-picks-privacy.test.js for what
// each connection receives.

const { test, describe } = require('node:test');
const assert = require('node:assert');
const { GameEngine } = require('../src/game');

const store = () => ({ getUsed: () => [], markUsed() {}, resetUsed() {} });
const sets = {
  s: {
    id: 's',
    name: 'Set',
    description: '',
    questions: Array.from({ length: 9 }, (_, i) => ({
      id: 'q' + i,
      topic: 'T',
      text: 'Question ' + i,
      options: ['a', 'b', 'c', 'd'],
      correct: 1,
      explanation: 'because',
      difficulty: 'hard'
    }))
  }
};
const RIGHT = 1;
const WRONG = 2;

function lobby({ timerSeconds = 60, winScore = 3 } = {}) {
  return new GameEngine({ sets, order: ['s'], store: store(), winScore, timerSeconds });
}
// A match with a0, a1… in team A and b0, b1… in team B.
function match(a, b, { on = true, ...options } = {}) {
  const e = lobby(options);
  const seat = (team, n) => {
    for (let i = 0; i < n; i++) {
      const id = team.toLowerCase() + i;
      e.join(id, id);
      e.game.players[id].team = team;
    }
  };
  seat('A', a);
  seat('B', b);
  e.game.phase = 'ready';
  if (on) assert.strictEqual(e.setPickFirst(true), true);
  assert.deepStrictEqual(e.start(), { ok: true });
  return e;
}
const pick = (e, id, answer, now) => e.pick(id, answer, e.game.questionNumber, now);
const step = (e) => e.game.step;
const views = (e) => ({
  A: e.publicState('player', 'A'),
  B: e.publicState('player', 'B'),
  watcher: e.publicState('player'),
  host: e.publicState('host')
});

describe('first picks, off', () => {
  test('off by default, and the game is the one without the option', () => {
    const e = match(3, 2, { on: false });
    assert.strictEqual(e.pickFirst, false);
    assert.strictEqual(step(e), null);
    assert.strictEqual(pick(e, 'a0', RIGHT), false, 'picks are refused');
    for (const s of Object.values(views(e)))
      for (const key of ['step', 'progress', 'counts', 'first']) assert.ok(!(key in s), key);
    assert.strictEqual(e.vote('a0', RIGHT), true, 'a team can lock at once');
    e.vote('b0', WRONG);
    assert.strictEqual(e.phase, 'reveal');
    for (const s of Object.values(views(e))) assert.ok(!('first' in s));
  });
});

describe('first picks, settings', () => {
  test('on or off only before the match, and only true or false', () => {
    const e = lobby();
    for (const bad of ['true', 1, null, undefined, {}])
      assert.strictEqual(e.setPickFirst(bad), false);
    assert.strictEqual(e.setPickFirst(true), true);
    const m = match(2, 2);
    assert.strictEqual(m.setPickFirst(false), false, 'during a question');
    m.hostReveal();
    assert.strictEqual(m.setPickFirst(false), false, 'at the reveal');
    m.endMatch();
    assert.strictEqual(m.setPickFirst(false), false, 'after the match, as with the target');
    m.resetMatch();
    assert.strictEqual(m.pickFirst, true, 'a new match keeps the choice');
    assert.strictEqual(m.setPickFirst(false), true);
  });

  test('45 seconds by default, 20 to 120, from the next question', () => {
    const e = match(2, 2);
    assert.strictEqual(e.pickSeconds, 45);
    const left = () => Math.round((e.game.deadline - Date.now()) / 1000);
    assert.strictEqual(left(), 45);
    for (const bad of [19, 10, 121, 0, 30.5, '30', null, undefined])
      assert.strictEqual(e.setPickSeconds(bad), false, String(bad));
    assert.strictEqual(e.setPickSeconds(20), true);
    assert.strictEqual(left(), 45, 'not this question');
    e.hostReveal();
    e.next();
    assert.strictEqual(left(), 20);
    assert.strictEqual(e.setPickSeconds(120), true);
  });
});

describe('first picks, thinking', () => {
  test('a pick can change until the step ends, and the totals count the last one', () => {
    const e = match(3, 2);
    assert.strictEqual(pick(e, 'a0', WRONG), 'saved');
    assert.strictEqual(pick(e, 'a0', RIGHT), 'saved');
    assert.strictEqual(e.pickOf('a0'), RIGHT);
    assert.deepStrictEqual(e.publicState('player', 'A').progress, {
      A: { picked: 1, of: 3 },
      B: { picked: 0, of: 2 }
    });
    pick(e, 'a1', RIGHT);
    pick(e, 'a2', WRONG);
    pick(e, 'b0', WRONG);
    assert.strictEqual(step(e), 'think', 'the other team is still picking');
    assert.strictEqual(pick(e, 'b1', WRONG), 'done');
    assert.strictEqual(step(e), 'discuss', 'both teams start talking together');
    assert.deepStrictEqual(e.publicState('player', 'A').counts, { total: 3, by: [0, 2, 1, 0] });
    assert.strictEqual(pick(e, 'a0', 0), false, 'too late');
  });

  test('refused: a wrong question, a wrong answer, a watcher, a team lock', () => {
    const e = match(2, 2);
    e.join('late', 'Late');
    assert.strictEqual(e.pick('a0', RIGHT, 2), false);
    assert.strictEqual(e.pick('a0', RIGHT), false, 'the question has to be named');
    for (const bad of [4, -1, '1', null, 1.5]) assert.strictEqual(pick(e, 'a0', bad), false);
    assert.strictEqual(pick(e, 'late', RIGHT), false);
    assert.strictEqual(pick(e, 'nobody', RIGHT), false);
    assert.strictEqual(e.vote('a0', RIGHT), false, 'no team answer while people think');
    assert.strictEqual(e.game.votes.A, null);
    assert.deepStrictEqual(e._progress(), { A: { picked: 0, of: 2 }, B: { picked: 0, of: 2 } });
  });

  test('an id that is also a word of the language is not a pick', () => {
    const e = match(2, 2);
    e.game.players.toString = { ...e.game.players.a0, id: 'toString', team: 'A' };
    assert.strictEqual(e._progress().A.picked, 0);
    assert.strictEqual(e.pickOf('constructor'), null);
  });

  test('when time runs out, the discussion starts and only then its own clock', () => {
    const e = match(3, 2, { timerSeconds: 60 });
    pick(e, 'a0', RIGHT);
    pick(e, 'a1', RIGHT);
    const end = e.game.deadline;
    assert.strictEqual(pick(e, 'a2', RIGHT, end), false, 'a pick at the last moment is late');
    e.checkTimeout(end - 1);
    assert.strictEqual(step(e), 'think');
    assert.strictEqual(e.checkTimeout(end), true);
    assert.strictEqual(step(e), 'discuss');
    assert.strictEqual(e.phase, 'question', 'nothing is revealed');
    assert.strictEqual(e.game.deadline, end + 60000);
    assert.strictEqual(e.checkTimeout(end + 60000), true);
    assert.strictEqual(e.phase, 'reveal');
  });

  test('with the question timer off, thinking still has a clock and talking has none', () => {
    const e = match(2, 2, { timerSeconds: 0 });
    assert.ok(e.game.deadline > Date.now());
    e.checkTimeout(e.game.deadline);
    assert.strictEqual(step(e), 'discuss');
    assert.strictEqual(e.game.deadline, null);
    assert.strictEqual(e.checkTimeout(Date.now() + 1e9), false);
  });

  test('the host can skip ahead, once', () => {
    const e = match(3, 3);
    pick(e, 'a0', RIGHT);
    assert.strictEqual(e.startDiscussion(), true);
    assert.strictEqual(e.startDiscussion(), false);
    assert.strictEqual(step(e), 'discuss');
  });

  test('progress is shown at most once per tick, and only when it changed', () => {
    const e = match(3, 3);
    assert.strictEqual(e.checkTimeout(), false);
    pick(e, 'a0', RIGHT);
    pick(e, 'b0', RIGHT);
    assert.strictEqual(e.checkTimeout(), true);
    assert.strictEqual(e.checkTimeout(), false);
    pick(e, 'a0', WRONG);
    assert.strictEqual(e.checkTimeout(), false, 'changing a pick tells nobody anything');
  });
});

describe('first picks, people coming and going', () => {
  const later = (ms) => Date.now() + ms;

  test('a late joiner watches and is not waited for', () => {
    const e = match(2, 2);
    e.join('late', 'Late');
    ['a0', 'a1', 'b0'].forEach((id) => pick(e, id, RIGHT));
    assert.strictEqual(pick(e, 'b1', RIGHT), 'done');
  });

  test('a refresh keeps the pick, and does not end the step for the others', () => {
    const e = match(2, 2);
    ['a0', 'b0', 'b1'].forEach((id) => pick(e, id, RIGHT));
    e.setConnected('a1', false); // the only one still to pick
    e.checkTimeout(later(4000));
    assert.strictEqual(step(e), 'think', 'waited for during 5 seconds');
    e.setConnected('a0', false);
    e.join('a0', 'a0');
    assert.strictEqual(e.pickOf('a0'), RIGHT);
    e.join('a1', 'a1');
    e.checkTimeout(later(10000));
    assert.strictEqual(step(e), 'think', 'back in time');
  });

  test('another name with the same id is another person: the pick is gone', () => {
    const e = match(3, 2);
    pick(e, 'a0', WRONG);
    e.join('a0', ' a0 ');
    assert.strictEqual(e.pickOf('a0'), WRONG, 'the same name');
    e.join('a0', 'Someone else');
    assert.strictEqual(e.pickOf('a0'), null);
    ['a1', 'a2'].forEach((id) => pick(e, id, RIGHT));
    e.startDiscussion();
    assert.deepStrictEqual(e.publicState('player', 'A').counts, { total: 2, by: [0, 2, 0, 0] });
  });

  test('both saved and one is gone: the other is not a team of one', () => {
    const e = match(2, 2);
    ['a0', 'a1'].forEach((id) => pick(e, id, RIGHT));
    e.setConnected('a1', false, Date.now() - 6000);
    e.checkTimeout();
    assert.strictEqual(step(e), 'think', 'the other team is still picking');
    assert.deepStrictEqual(e.publicState('player', 'A').progress.A, {
      picked: 1,
      of: 1,
      notAlone: true
    });
    assert.strictEqual(pick(e, 'a0', WRONG), 'saved', 'and can still change');
    e.leave('a1'); // leaving takes the pick away, and then it is one
    assert.deepStrictEqual(e.publicState('player', 'A').progress.A, { picked: 1, of: 1 });
    assert.strictEqual(pick(e, 'a0', RIGHT), false);
  });

  test('gone for longer: not waited for, but a saved pick still counts', () => {
    const e = match(3, 2);
    ['a0', 'a1', 'b0', 'b1'].forEach((id) => pick(e, id, RIGHT));
    e.setConnected('a0', false);
    e.setConnected('a2', false);
    assert.strictEqual(e.checkTimeout(later(6000)), true);
    assert.strictEqual(step(e), 'discuss');
    assert.strictEqual(e.publicState('player', 'A').counts.total, 2);
  });

  test('leaving takes the pick away while thinking, and changes nothing after', () => {
    const e = match(4, 2);
    pick(e, 'a0', WRONG);
    e.leave('a0');
    assert.strictEqual(e.pickOf('a0'), null);
    ['a1', 'a2', 'a3', 'b0', 'b1'].forEach((id) => pick(e, id, RIGHT));
    const counts = { total: 3, by: [0, 3, 0, 0] };
    assert.deepStrictEqual(e.publicState('player', 'A').counts, counts);
    e.leave('a1');
    e.setConnected('a2', false);
    assert.deepStrictEqual(e.publicState('player', 'A').counts, counts);
  });

  test('everyone disconnects: the step runs to its limit', () => {
    const e = match(2, 2);
    pick(e, 'a0', RIGHT);
    ['a0', 'a1', 'b0', 'b1'].forEach((id) => e.setConnected(id, false));
    e.checkTimeout(later(20000));
    assert.strictEqual(step(e), 'think');
    e.checkTimeout(e.game.deadline);
    assert.strictEqual(step(e), 'discuss');
  });

  test('a team of one does not pick and is not waited for', () => {
    const e = match(1, 2);
    assert.strictEqual(pick(e, 'a0', RIGHT), false);
    pick(e, 'b0', RIGHT);
    assert.strictEqual(pick(e, 'b1', RIGHT), 'done');
    assert.deepStrictEqual(e.publicState('player', 'A').counts, { alone: true });
    e.hostReveal();
    assert.strictEqual(e.publicState('player', 'A').first.A, null);
  });

  test('two teams of one go straight to the discussion', () => {
    const e = match(1, 1);
    assert.strictEqual(step(e), 'discuss');
    assert.ok(e.game.deadline > Date.now() + 50000, 'with its full time');
  });
});

describe('first picks, what each viewer learns', () => {
  // Team A of `n`, of whom `right` pick the right answer and `skip` nobody.
  function revealed(n, right, skip = 0) {
    const e = match(n, 2);
    for (let i = 0; i < n - skip; i++) pick(e, 'a' + i, i < right ? RIGHT : WRONG);
    e.startDiscussion();
    e.hostReveal();
    return e;
  }
  const lines = (e) =>
    Object.fromEntries(Object.entries(views(e)).map(([who, s]) => [who, s.first.A]));

  test('totals go to their own team only, before the reveal', () => {
    const e = match(3, 2);
    ['a0', 'a1', 'a2'].forEach((id) => pick(e, id, WRONG));
    e.startDiscussion();
    const v = views(e);
    assert.deepStrictEqual(v.A.counts, { total: 3, by: [0, 0, 3, 0] });
    assert.deepStrictEqual(v.B.counts, { total: 0 }, 'nobody picked');
    for (const who of ['watcher', 'host']) assert.ok(!('counts' in v[who]), who);
    for (const s of Object.values(v)) assert.ok(!('first' in s));
  });

  test('a single pick is not shown: everyone would know whose it is', () => {
    const e = match(5, 2);
    pick(e, 'a3', WRONG);
    e.startDiscussion();
    assert.deepStrictEqual(e.publicState('player', 'A').counts, { total: 1 });
    e.hostReveal();
    assert.deepStrictEqual(lines(e), { A: null, B: null, watcher: null, host: null });
  });

  test('2 or 3 picks: the line is for the team itself', () => {
    for (const n of [2, 3]) {
      const l = lines(revealed(n, 2));
      assert.deepStrictEqual(l.A, { right: 2, of: n, missing: false });
      assert.deepStrictEqual([l.B, l.watcher, l.host], [null, null, null]);
    }
  });

  test('4 picks or more: exact for all, unless fewer than 2 were right', () => {
    for (const n of [4, 5])
      for (let right = 0; right <= n; right++) {
        const l = lines(revealed(n, right));
        const exact = { right, of: n, missing: false };
        assert.deepStrictEqual(l.A, exact);
        const others = right < 2 ? { fewer: true, of: n, missing: false } : exact;
        for (const who of ['B', 'watcher', 'host']) assert.deepStrictEqual(l[who], others);
      }
  });

  test('someone who did not pick is left out of the number, and it says so', () => {
    assert.deepStrictEqual(lines(revealed(5, 2, 1)).host, { right: 2, of: 4, missing: true });
    assert.strictEqual(lines(revealed(5, 2, 2)).host, null, 'only 3 picked');
  });

  test('a reveal while people think: no points, and the picks are gone unseen', () => {
    const e = match(5, 4);
    ['a0', 'a1', 'a2', 'a3', 'b0', 'b1'].forEach((id) => pick(e, id, RIGHT));
    assert.strictEqual(e.hostReveal(), true);
    assert.strictEqual(e.phase, 'reveal');
    assert.deepStrictEqual([e.game.teams.A.score, e.game.teams.B.score], [0, 0]);
    assert.strictEqual(e.game.picks.size, 0);
    for (const s of Object.values(views(e))) assert.ok(!('first' in s) && !('counts' in s));
  });
});

describe('first picks, nothing is kept', () => {
  test('who picked what is deleted when the step ends', () => {
    const e = match(3, 2);
    ['a0', 'a1', 'a2', 'b0', 'b1'].forEach((id) => pick(e, id, RIGHT));
    assert.strictEqual(e.game.picks.size, 0);
    assert.strictEqual(e.pickOf('a0'), null);
  });

  test('only the locked answer scores, and the recap has no first picks', () => {
    const e = match(4, 4, { winScore: 1 });
    ['a0', 'a1', 'a2', 'a3'].forEach((id) => pick(e, id, RIGHT));
    ['b0', 'b1', 'b2', 'b3'].forEach((id) => pick(e, id, WRONG));
    e.vote('a0', WRONG);
    e.vote('b0', RIGHT);
    assert.strictEqual(e.phase, 'gameover');
    assert.strictEqual(e.game.winner, 'B');
    const s = e.publicState('host');
    assert.deepStrictEqual(s.first.A, { right: 4, of: 4, missing: false }, 'the last line stays');
    const plain = match(4, 4, { on: false });
    plain.hostReveal();
    assert.deepStrictEqual(
      Object.keys(e.game.history[0]).sort(),
      Object.keys(plain.game.history[0]).sort()
    );
  });

  test('ending, restarting and the next question delete the totals', () => {
    const played = () => {
      const e = match(4, 4);
      ['a0', 'a1', 'a2', 'a3'].forEach((id) => pick(e, id, RIGHT));
      e.startDiscussion();
      return e;
    };
    const gone = (e, what) => {
      assert.strictEqual(e.game.first, null, what);
      assert.strictEqual(e.game.picks.size, 0, what);
    };
    let e = played();
    e.endMatch();
    gone(e, 'ended while talking');
    e = played();
    e.hostReveal();
    e.endMatch();
    gone(e, 'ended at the reveal');
    e = played();
    e.resetMatch();
    gone(e, 'new match');
    e = played();
    e.hostReveal();
    e.next();
    gone(e, 'next question');
    assert.strictEqual(step(e), 'think');
    e = match(4, 4);
    pick(e, 'a0', RIGHT);
    e.endMatch();
    gone(e, 'ended while thinking');
    assert.strictEqual(step(e), null);
  });
});
