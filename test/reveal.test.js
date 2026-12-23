'use strict';
// At the reveal the verdict and the explanation are on screen without scrolling
// wherever they can be. Where they can't, a cue says "Explanation below".
// Every question, in Chrome. SKIPPED where Chrome is missing.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const { skip, until, start } = require('./helpers/chrome');
const { sets, total, gameState, openAt } = require('./helpers/questions');

// Width, height, and how many of the 664 questions may need the cue.
const SIZES = [
  [1280, 720, 0],
  [1366, 768, 0],
  [1440, 800, 0],
  [960, 720, 0],
  [390, 844, 0],
  [360, 740, 0],
  [375, 667, 0],
  [375, 553, total], // an old iPhone SE with the browser's own bars
  [844, 390, total]
];
const long = sets.find((s) => s.id === 'security').questions.find((q) => q.id === 'q086');

// These run in the page.
/* eslint no-unused-vars: off */
/* global document, getComputedStyle, innerHeight, innerWidth, render, gameState, scrollY */
/* global $, joined:writable, myPublicId:writable, showGame */
// Two teams that chose two different wrong answers make the answers tallest.
function votes(q, kind) {
  if (kind === 'one right') return {};
  const v = { A: (q.correct + 1) % 4, B: (q.correct + 2) % 4 };
  const lastReveal = { correct: q.correct, results: { A: false, B: false } };
  return { teamVotes: v, ownVote: v.A, lastReveal };
}
function look() {
  const box = (el) => el.getBoundingClientRect();
  const wrong = [];
  const cue = $('whyMore') && !$('whyMore').hidden ? $('whyBtn') : null;
  const floor = cue ? box(cue).top : innerHeight;
  const size = (el) => parseFloat(getComputedStyle(el).fontSize);
  if (box($('verdict')).top < 0 || box($('verdict')).bottom > floor) wrong.push('no verdict');
  const hidden = box($('why')).bottom > innerHeight + 1;
  if (hidden && !cue) wrong.push('the explanation is cut off without a cue');
  if (!hidden && cue) wrong.push('a cue with nothing hidden');
  if (cue && (box(cue).bottom > innerHeight || box(cue).right > innerWidth))
    wrong.push('the cue is off the screen');
  const correct = box(document.querySelector('.answer.correct'));
  const seesCorrect = correct.top >= 0 && correct.bottom <= floor;
  for (const el of [...document.querySelectorAll('.answer .txt, .tag'), $('why')])
    if (size(el) < 16) wrong.push('text under 16px');
  return { wrong, hidden, seesCorrect, scrolled: scrollY > 0 };
}
function checkAll(sets) {
  joined = true;
  myPublicId = 'me';
  showGame(true);
  const r = { count: 0, cues: 0, correctOff: 0, scrolled: 0, problems: [] };
  for (const kind of ['one right', 'both wrong'])
    for (const set of sets)
      for (const q of set.questions) {
        r.count++;
        render(gameState('question', set, q, r.count));
        render(gameState('reveal', set, q, r.count, votes(q, kind)));
        const { wrong, hidden, seesCorrect, scrolled } = look();
        if (hidden) r.cues++;
        if (scrolled) r.scrolled++;
        if (!seesCorrect) r.correctOff++;
        if (wrong.length) r.problems.push(`${set.id} ${q.id}, ${kind}: ${wrong.join(', ')}`);
      }
  return r;
}
const PAGE_CODE = [gameState, votes, look, checkAll].join(';\n');

describe('the reveal', { skip }, () => {
  let browser, run;
  before(async () => {
    browser = await start();
    run = browser.run;
  });
  after(() => browser && browser.stop());

  for (const [width, height, cues] of SIZES) {
    test(`${width}x${height}: verdict and explanation on screen, or a cue`, async (t) => {
      await openAt(browser, width, height);
      const r = await run(`${PAGE_CODE}; checkAll(${JSON.stringify(sets)})`);
      t.diagnostic(
        `${r.cues} cues, ${r.scrolled} scrolled, correct answer off screen ${r.correctOff}, of ${r.count}`
      );
      assert.strictEqual(r.count, total * 2);
      assert.ok(!r.problems.length, `${r.problems.length}: ${r.problems.slice(0, 4).join('\n')}`);
      assert.strictEqual(r.correctOff, 0, 'the correct answer stays on screen');
      assert.ok(r.cues <= cues, `${r.cues} questions need the cue`);
    });
  }

  test('the cue with a mouse, a keyboard and a screen reader', async () => {
    const q = { ...long, explanation: (long.explanation + ' ').repeat(3).trim() };
    const more = JSON.stringify(votes(q, 'both wrong'));
    const draw = (phase, extra = {}) =>
      run(
        `render(gameState('${phase}', { id: 'x' }, ${JSON.stringify(q)}, 1, { ...${
          phase === 'reveal' ? more : '{}'
        }, ...${JSON.stringify(extra)} }))`
      );
    const cue = () => run(`!$('whyMore').hidden`);
    const seen = () => run(`$('why').getBoundingClientRect().bottom <= innerHeight`);
    const again = async () => {
      await openAt(browser, 375, 553);
      await run(`${PAGE_CODE}; joined = true; myPublicId = 'me'; showGame(true)`);
      await draw('question');
      await draw('reveal');
      assert.deepStrictEqual(await run('look().wrong'), []);
      assert.ok(await cue(), 'the cue is there');
    };

    await again();
    const { nodes } = await browser.send('Accessibility.getFullAXTree');
    assert.ok(
      nodes.some((n) => n.role?.value === 'button' && n.name?.value === 'Explanation below')
    );
    const at = await run('scrollY');
    await draw('reveal', { winScore: 4 }); // an update in the same phase
    assert.strictEqual(await run('scrollY'), at, 'an update does not move the page');
    await run(`$('whyBtn').focus()`);
    for (const type of ['keyDown', 'keyUp'])
      await browser.send('Input.dispatchKeyEvent', {
        type,
        key: 'Enter',
        code: 'Enter',
        windowsVirtualKeyCode: 13,
        ...(type === 'keyDown' ? { text: '\r' } : {})
      });
    await until(async () => !(await cue()), 'the cue goes');
    assert.ok(await seen(), 'the end of the explanation is on screen');
    assert.strictEqual(await run('document.activeElement.id'), 'why');

    await again();
    await run('scrollTo(0, 99999)');
    await until(async () => !(await cue()), 'the cue goes after scrolling');
    await run('scrollTo(0, 0)');
    await draw('reveal', { winScore: 4 });
    assert.strictEqual(await cue(), false, 'and does not come back');
    await draw('login');
    await draw('question');
    assert.strictEqual(await cue(), false, 'never during a question');
  });
});
