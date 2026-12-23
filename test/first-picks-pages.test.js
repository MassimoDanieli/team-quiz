'use strict';
// First picks on the big screen, which nobody can scroll, and on every page at
// phone widths, with the longest names. In Chrome. SKIPPED where it is missing.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const { skip, start } = require('./helpers/chrome');
const { sets, total, gameState, openAt } = require('./helpers/questions');
const { pickState } = require('./helpers/first-picks');

// These run in the page.
/* eslint no-unused-vars: off */
/* global document, getComputedStyle, innerHeight, render, gameState, pickState, show, $ */
/* global showing:writable, joined:writable, myPublicId:writable, showGame */
function openPage(page) {
  if (page === 'index') {
    joined = true;
    myPublicId = 'me';
    showGame(true);
  } else if (page === 'host') {
    show('hostLogin', false);
    show('hostApp', true);
  } else {
    showing = true;
    show('joinScreen', false);
    show('displayScreen', true);
  }
}
function checkSlide(sets) {
  const problems = [];
  let count = 0;
  let smallest = 9;
  for (const set of sets)
    for (const q of set.questions) {
      count++;
      for (const step of ['think', 'discuss', 'reveal', 'gameover']) {
        render(pickState(step, set, q, count));
        const wrong = [];
        const stage = $('stage');
        if (stage.scrollHeight > stage.clientHeight || stage.scrollWidth > stage.clientWidth)
          wrong.push('does not fit');
        smallest = Math.min(smallest, Number(stage.style.getPropertyValue('--fit')));
        const rest = document.querySelector('#teams .time').getBoundingClientRect();
        if (step !== 'gameover' && rest.bottom > innerHeight)
          wrong.push('the team list is cut off');
        const lines = $(step === 'gameover' ? 'lastFirst' : 'firstLines');
        const shown = [...lines.children].filter((p) => p.getClientRects().length).length;
        const expected = step === 'reveal' || step === 'gameover' ? 2 : 0;
        if (shown !== expected) wrong.push(shown + ' lines');
        if (step === 'think' && $('statusA').textContent !== '4 of 5 picked')
          wrong.push('no progress');
        if (wrong.length) problems.push(`${set.id} ${q.id}, ${step}: ${wrong.join(', ')}`);
      }
    }
  return { count, problems, smallest };
}
function sideways(sets) {
  const problems = [];
  let n = 0;
  for (const set of sets)
    for (const step of ['think', 'discuss', 'reveal', 'gameover']) {
      render(pickState(step, set, set.questions[0], ++n));
      const root = document.documentElement;
      if (root.scrollWidth > root.clientWidth)
        problems.push(`${set.id}, ${step}: ${root.scrollWidth - root.clientWidth}px too wide`);
    }
  return problems;
}
const PAGE_CODE = [gameState, pickState, openPage, checkSlide, sideways].join(';\n');

describe('first picks on every page', { skip }, () => {
  let browser;
  before(async () => {
    browser = await start();
  });
  after(() => browser && browser.stop());

  for (const [width, height] of [
    [1280, 720],
    [1920, 1080]
  ])
    test(`big screen, ${width}x${height}: every question fits on the slide`, async (t) => {
      await openAt(browser, width, height, 'spectate.html');
      const r = await browser.run(
        `${PAGE_CODE}; openPage('spectate'); checkSlide(${JSON.stringify(sets)})`
      );
      t.diagnostic(`smallest text ${r.smallest}`);
      assert.strictEqual(r.count, total);
      assert.ok(!r.problems.length, `${r.problems.length}: ${r.problems.slice(0, 4).join('\n')}`);
    });

  for (const page of ['index', 'host', 'spectate'])
    test(`${page}: no sideways scrolling, down to 320 px`, async () => {
      for (const width of [320, 375, 390, 700, 1280]) {
        await openAt(browser, width, 667, page + '.html');
        const problems = await browser.run(
          `${PAGE_CODE}; openPage('${page}'); sideways(${JSON.stringify(sets)})`
        );
        assert.deepStrictEqual(problems, [], width + ' px');
      }
    });

  test('host panel: its button is on screen while people pick', async () => {
    for (const [width, height] of [
      [1280, 720],
      [390, 844],
      [375, 667]
    ]) {
      await openAt(browser, width, height, 'host.html');
      const seen = await browser.run(`${PAGE_CODE}; openPage('host');
        render(pickState('think', { id: 'x' }, ${JSON.stringify(sets[0].questions[0])}, 1));
        ['mainBtn', 'revealBtn'].map((id) => $(id).getBoundingClientRect())
          .every((r) => r.top >= 0 && r.bottom <= innerHeight && r.width > 0)`);
      assert.ok(seen, `${width}x${height}`);
    }
  });
});
