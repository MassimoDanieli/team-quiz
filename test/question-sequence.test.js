'use strict';
// A question must look the same whatever was on the page before it: the last
// answer and its explanation must not change its size or hide the "More answers
// below" cue. Real sequences, in Chrome. SKIPPED where Chrome is missing.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const { skip, start } = require('./helpers/chrome');
const { sets, gameState, openAt } = require('./helpers/questions');

const SIZES = [
  [1280, 720],
  [960, 720],
  [390, 844],
  [375, 667],
  [375, 553],
  [844, 340]
];
const find = (set, id) => ({
  set,
  q: sets.find((s) => s.id === set).questions.find((q) => q.id === id)
});
// Every question once, mixed across the sets, the same way on every run.
const all = sets.flatMap((s) => s.questions.map((q) => ({ set: s.id, q })));
const mixed = all.map((_, i) => all[(i * 211) % all.length]); // 211 shares no factor with 664
const order = [
  find('java-devops-advanced', 'q016'), // an explanation with one very long word
  find('observability', 'q030'),
  ...mixed
];

// These run in the page.
/* eslint no-unused-vars: off */
/* global document, innerHeight, dispatchEvent, scrollTo, scrollY, render, gameState, showGame */
/* global joined:writable, myPublicId:writable, prev:writable */
function look() {
  const $ = (id) => document.getElementById(id);
  const act = $('actRow').getBoundingClientRect().top;
  const answers = [...document.querySelectorAll('.answer')];
  const style = $('qpanel').style;
  return {
    room: style.getPropertyValue('--room'),
    type: style.getPropertyValue('--type'),
    cue: !!$('moreBtn').getClientRects().length,
    hidden: answers.filter((a) =>
      [...a.children].some((c) => c.getBoundingClientRect().bottom > act + 1)
    ).length,
    scrolled: scrollY
  };
}
function play(order) {
  joined = true;
  myPublicId = 'me';
  showGame(true);
  const problems = [];
  const why = document.getElementById('why');
  order.forEach(({ set, q }, i) => {
    // What it looks like on a clean page.
    render(gameState('login', { id: set }, q, i));
    document.getElementById('result').hidden = true;
    why.textContent = '';
    scrollTo(0, 0);
    render(gameState('question', { id: set }, q, i + 1));
    const clean = look();
    // The same, after the reveal of the question before it, read to the end.
    const last = order[(i || order.length) - 1];
    render(gameState('reveal', { id: last.set }, last.q, i));
    scrollTo(0, 99999);
    dispatchEvent(new Event('scroll'));
    render(gameState('question', { id: set }, q, i + 1));
    const now = look();
    if (JSON.stringify(now) !== JSON.stringify(clean))
      problems.push(
        `${set} ${q.id} after ${last.set} ${last.q.id}: ${JSON.stringify(now)}, clean ${JSON.stringify(clean)}`
      );
    if (now.hidden > 0 !== now.cue)
      problems.push(`${set} ${q.id}: ${now.hidden} answers hidden, cue ${now.cue}`);
  });
  return problems;
}

describe('one question after another', { skip }, () => {
  let browser;
  before(async () => {
    browser = await start();
  });
  after(() => browser && browser.stop());

  for (const [width, height] of SIZES) {
    test(`${width}x${height}: the last explanation changes nothing`, async () => {
      assert.strictEqual(new Set(mixed).size, all.length, 'every question is in the sequence');
      await openAt(browser, width, height);
      const problems = await browser.run(
        `${gameState};${look};(${play})(${JSON.stringify(order)})`
      );
      assert.ok(
        !problems.length,
        `${problems.length} problems, such as:\n${problems.slice(0, 4).join('\n')}`
      );
    });
  }

  test('the fit runs when nothing of the last phase is left', async () => {
    await openAt(browser, 375, 667);
    const [first, second] = order;
    const left = await browser.run(`${gameState}; (() => {
      joined = true; myPublicId = 'me'; showGame(true);
      const left = [];
      const real = fitQuestion;
      fitQuestion = (...args) => {
        for (const id of ['result', 'outcome', 'recapPanel', 'lobbyPanel'])
          if (document.getElementById(id).getClientRects().length) left.push(id);
        real(...args);
      };
      const draw = ({ set, q }, phase, n) => render(gameState(phase, { id: set }, q, n));
      for (const before of ['login', 'reveal', 'gameover']) {
        draw(${JSON.stringify(first)}, before, 1);
        draw(${JSON.stringify(second)}, 'question', 2);
      }
      return left;
    })()`);
    assert.deepStrictEqual(left, []);
  });

  test('the cue is there without a tap or a scroll, once the page has settled', async () => {
    await openAt(browser, 375, 553);
    const [first, second] = order;
    const draw = (phase, { set, q }, n) =>
      browser.run(
        `render(gameState('${phase}', { id: '${set}' }, ${JSON.stringify(q)}, ${n}));
         new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))`
      );
    await browser.run(`${gameState};${look};
      joined = true; myPublicId = 'me'; showGame(true)`);
    await draw('question', first, 1);
    await draw('reveal', first, 1);
    await browser.run('scrollTo(0, 99999)');
    await draw('question', second, 2);
    const now = await browser.run('look()');
    assert.ok(now.hidden > 0, 'this size hides an answer');
    assert.ok(now.cue, 'and the cue says so');
    assert.strictEqual(now.scrolled, 0);
  });
});
