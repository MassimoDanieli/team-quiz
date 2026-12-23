'use strict';
// Every new phase shows its important part first, wherever the player had
// scrolled to; an update within a phase leaves the page where it is.
// In Chrome. SKIPPED where Chrome is missing.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const { skip, until, start } = require('./helpers/chrome');
const { sets, total, gameState, openAt } = require('./helpers/questions');

const SIZES = [
  [390, 844],
  [375, 667],
  [844, 390],
  [1280, 720]
];
// What must be on screen first.
const FIRST = {
  login: '#lobbyTitle',
  ready: '#lobbyTitle',
  question: '#qtext',
  reveal: '#verdict',
  gameover: '#outcome .winner-name'
};
const set = sets.find((s) => s.id === 'security');
const q = set.questions.find((x) => x.id === 'q086'); // the longest answers

// These run in the page.
/* eslint no-unused-vars: off */
/* global document, innerHeight, scrollTo, scrollY, render, gameState, showGame */
/* global joined:writable, myPublicId:writable */
function onScreen(selector) {
  const el = document.querySelector(selector);
  if (!el || !el.getClientRects().length) return selector + ' is not shown';
  const r = el.getBoundingClientRect();
  return r.top >= 0 && r.bottom <= innerHeight
    ? ''
    : `${selector} is at ${Math.round(r.top)} to ${Math.round(r.bottom)} of ${innerHeight}`;
}
function checkVerdicts(sets) {
  const problems = [];
  let count = 0;
  for (const set of sets)
    for (const q of set.questions) {
      count++;
      for (const from of [0, 99999]) {
        render(gameState('question', set, q, count));
        scrollTo(0, from);
        render(gameState('reveal', set, q, count));
        const wrong = onScreen('#verdict');
        if (wrong) problems.push(`${set.id} ${q.id}, from ${from}: ${wrong}`);
        render(gameState('login', set, q, count));
      }
    }
  return { count, problems };
}

describe('each phase shows the important part first', { skip }, () => {
  let browser, run;
  before(async () => {
    browser = await start();
    run = browser.run;
  });
  after(() => browser && browser.stop());

  const draw = (phase, number, more = {}) =>
    run(`render(gameState('${phase}', { id: 'security' }, ${JSON.stringify(q)}, ${number}, ${JSON.stringify(more)}));
      new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))`);
  async function open(width, height) {
    await openAt(browser, width, height);
    await run(`${gameState};${onScreen};${checkVerdicts};
      joined = true; myPublicId = 'me'; showGame(true)`);
  }
  // Enough players to make the lobby longer than the window.
  const crowd = (phase, n = 60) => ({
    players: Array.from({ length: n }, (_, i) => ({
      id: i ? 'p' + i : 'me',
      name: 'Player number ' + i,
      team: phase === 'login' ? null : 'A'
    }))
  });

  for (const [width, height] of SIZES) {
    test(`${width}x${height}: from the bottom of one phase to the next`, async () => {
      await open(width, height);
      const steps = [
        ['login', 0],
        ['ready', 0],
        ['question', 1],
        ['reveal', 1],
        ['question', 2],
        ['reveal', 2],
        ['gameover', 2],
        ['login', 0],
        ['ready', 0]
      ];
      for (const [phase, number] of steps) {
        const lobby = phase === 'login' || phase === 'ready';
        await draw(phase, number, lobby ? crowd(phase) : {});
        assert.strictEqual(await run(`onScreen('${FIRST[phase]}')`), '', `${phase} ${number}`);
        await run('scrollTo(0, 99999)');
      }
    });

    test(`${width}x${height}: an update within a phase does not move the page`, async () => {
      await open(width, height);
      for (const phase of ['login', 'ready', 'question', 'reveal', 'gameover']) {
        const more = phase === 'login' || phase === 'ready' ? crowd(phase) : {};
        await draw(phase, 1, more);
        await run('scrollTo(0, 60)');
        const at = await run('scrollY');
        const update =
          phase === 'question'
            ? { votes: { A: false, B: true } } // the other team locks in
            : { ...more, players: crowd(phase, 61).players };
        await draw(phase, 1, update);
        assert.strictEqual(await run('scrollY'), at, phase);
      }
    });

    test(`${width}x${height}: the verdict of every question`, async () => {
      await open(width, height);
      const r = await run(`checkVerdicts(${JSON.stringify(sets)})`);
      assert.strictEqual(r.count, total);
      assert.ok(!r.problems.length, `${r.problems.length}: ${r.problems.slice(0, 3).join('\n')}`);
    });
  }

  test('keyboard focus follows only when its place is gone, and each change is read once', async () => {
    await open(375, 667);
    await run(`window.said = [];
      new MutationObserver(() => {
        const text = document.getElementById('live').textContent;
        if (text) said.push(text);
      }).observe(document.getElementById('live'), { childList: true, characterData: true, subtree: true })`);
    const said = async (what) => {
      await until(() => run('said.length > 0'), what);
      await new Promise((r) => setTimeout(r, 200)); // anything else would come now
      return run('said.splice(0)');
    };
    const focused = () => run(`document.activeElement.id || document.activeElement.className`);

    await draw('question', 1);
    assert.match((await said('the question')).join('|'), /^Question 1\. [^|]*$/);
    await run(`document.querySelectorAll('.answer input')[3].focus()`);
    await draw('reveal', 1); // the radio buttons are gone
    assert.strictEqual(await focused(), 'verdict');
    assert.strictEqual(await run(`onScreen('#verdict')`), '');
    assert.match((await said('the answer')).join('|'), /^Correct answer: [^|]*$/);

    await draw('question', 2);
    assert.strictEqual(await focused(), 'qtext');
    await said('the next question');
    await run(`document.getElementById('lockBtn').focus()`);
    await draw('gameover', 2);
    assert.strictEqual(await focused(), 'winner-name');
    assert.match((await said('the result')).join('|'), /Match over\.[^|]*$/);
    await draw('login', 0);
    assert.strictEqual(await focused(), 'lobbyTitle');

    // Something that is still there keeps the focus.
    await run(`document.getElementById('soundToggle').focus()`);
    await draw('question', 1);
    await draw('reveal', 1);
    assert.strictEqual(await focused(), 'soundToggle');
  });
});
