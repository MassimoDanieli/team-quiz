'use strict';
// Every question with first picks on, against the same question without them.
// Split over several test files, so that they run side by side.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const { skip, start } = require('./chrome');
const { sets, total, gameState, openAt } = require('./questions');
const { pickState } = require('./first-picks');

// These run in the page.
/* eslint no-unused-vars: off */
/* global document, getComputedStyle, innerHeight, innerWidth, scrollY, render, gameState */
/* global pickState, $, joined:writable, myPublicId:writable, showGame */
function seen(el) {
  return !!el && el.getClientRects().length > 0;
}
function bar() {
  document.getAnimations().forEach((a) => a.finish()); // the warning slides in
  const act = $('actRow').getBoundingClientRect();
  const answers = [...document.querySelectorAll('.answer')];
  const covered = answers.some((a) => a.getBoundingClientRect().bottom > act.top + 0.5);
  const small = answers.some((a) =>
    [a, a.querySelector('.count')].some(
      (el) => el && parseFloat(getComputedStyle(el).fontSize) < 16
    )
  );
  return { fits: scrollY === 0 && !covered && act.bottom <= innerHeight + 0.5, small };
}
function checkQuestions(sets) {
  joined = true;
  myPublicId = 'me';
  showGame(true);
  const problems = [];
  const r = { count: 0, unfit: 0, unfitOff: 0, counts: 0, problems };
  let n = 0;
  for (const set of sets)
    for (const q of set.questions) {
      r.count++;
      const teams = {
        A: { name: 'W'.repeat(24), score: 10 },
        B: { name: 'M'.repeat(24), score: 10 }
      };
      const wrong = [];
      const selectLast = () => document.querySelectorAll('.answer input')[3].click();
      // Without first picks: does it fit in each state of the bar?
      const off = {};
      n++;
      render(gameState('question', set, q, n, { teams }));
      off.open = bar().fits;
      selectLast();
      off.open = bar().fits && off.open;
      render(gameState('question', set, q, n, { teams, deadline: Date.now() + 5000 }));
      off.open = bar().fits && off.open;
      render(gameState('question', set, q, n, { teams, votes: { A: true, B: false }, ownVote: 3 }));
      off.locked = bar().fits;
      if (!off.open || !off.locked) r.unfitOff++;

      let unfit = false;
      const look = (what, before) => {
        const { fits, small } = bar();
        if (!fits) unfit = true;
        if (!fits && before) wrong.push(what);
        if (small) wrong.push(what + ' under 16px');
        if (seen($('stepLine')) === seen($('qmeta'))) wrong.push(what + ': one line above it');
      };
      n++;
      const size = 2 + (r.count % 4); // teams of 2 to 5: each has its own hint
      render(pickState('think', set, q, n, { size }));
      look('think', off.open);
      if (!seen($('lockBtn'))) wrong.push('no button');
      selectLast();
      look('think, selected', off.open);
      render(pickState('think', set, q, n, { size, seconds: 5 }));
      look('think, last seconds', off.open);
      if (!seen($('warn'))) wrong.push('no warning');
      render(pickState('discuss', set, q, n));
      look('discuss', off.open);
      const shown = [...document.querySelectorAll('.count')].filter(seen).length;
      if (shown === 4) r.counts++;
      else if (!/A 10, B 10, C 10, D 10$/.test($('stepLine').textContent)) wrong.push('no counts');
      selectLast();
      look('discuss, selected', off.open);
      render(pickState('discuss', set, q, n, { seconds: 5 }));
      look('discuss, last seconds', off.open);
      render(pickState('discuss', set, q, n, { locked: true }));
      look('discuss, locked', off.locked);
      if (unfit) r.unfit++;
      if (wrong.length) problems.push(`${set.id} ${q.id}: ${wrong.join(', ')}`);
    }
  return r;
}
function checkReveals(sets) {
  joined = true;
  myPublicId = 'me';
  showGame(true);
  const problems = [];
  const r = { count: 0, scrolled: 0, scrolledOff: 0, newCues: 0, problems };
  let n = 0;
  for (const kind of ['one right', 'both wrong'])
    for (const set of sets)
      for (const q of set.questions) {
        r.count++;
        const v = { A: (q.correct + 1) % 4, B: (q.correct + 2) % 4 };
        const results = { A: false, B: false };
        const votes =
          kind === 'one right'
            ? {}
            : { teamVotes: v, ownVote: v.A, lastReveal: { correct: q.correct, results } };
        const teams = {
          A: { name: 'W'.repeat(24), score: 10 },
          B: { name: 'M'.repeat(24), score: 10 }
        };
        const look = () => {
          const box = (el) => el.getBoundingClientRect();
          const correct = box(document.querySelector('.answer.correct'));
          return {
            scrolled: scrollY > 0,
            cue: !$('whyMore').hidden,
            correct: correct.top >= 0 && correct.bottom <= innerHeight
          };
        };
        n++;
        render(gameState('question', set, q, n, { teams }));
        render(gameState('reveal', set, q, n, { teams, ...votes }));
        const off = look();
        n++;
        render(pickState('discuss', set, q, n));
        render(pickState('reveal', set, q, n, { state: votes }));
        const on = look();
        const wrong = [];
        if (on.scrolled) r.scrolled++;
        if (off.scrolled) r.scrolledOff++;
        if (on.scrolled && !off.scrolled) wrong.push('scrolls');
        if (on.cue && !off.cue) r.newCues++;
        if (off.correct && !on.correct) wrong.push('hides the correct answer');
        const line = $('firstLine').getBoundingClientRect();
        if (!seen($('firstLine')) || line.top < 0 || line.bottom > innerHeight)
          wrong.push('no line');
        if (parseFloat(getComputedStyle($('firstLine')).fontSize) < 16) wrong.push('under 16px');
        // Beside the question, the other team's line is on screen too.
        const list = document.querySelector('.team-list').getBoundingClientRect();
        if (innerWidth >= 1100 && list.bottom > innerHeight) wrong.push('the team list is cut off');
        if (!/^Fewer than 2 of the 4/.test($('firstB').textContent)) wrong.push('no other line');
        if (wrong.length) problems.push(`${set.id} ${q.id}, ${kind}: ${wrong.join(', ')}`);
      }
  return r;
}
const PAGE_CODE = [gameState, pickState, seen, bar, checkQuestions, checkReveals].join(';\n');

// Each size: width, height, whether everything has to fit, and how many reveals may
// need the "Explanation below" cue where they don't need it without first picks.
function fitTests(SIZES) {
  describe('first picks fit like the game without them', { skip }, () => {
    let browser;
    before(async () => {
      browser = await start();
    });
    after(() => browser && browser.stop());

    for (const [width, height, all, cues] of SIZES) {
      test(`${width}x${height}: picking and talking`, async (t) => {
        await openAt(browser, width, height);
        const r = await browser.run(`${PAGE_CODE}; checkQuestions(${JSON.stringify(sets)})`);
        t.diagnostic(`${r.unfit} don't fit, ${r.unfitOff} without first picks`);
        assert.strictEqual(r.count, total);
        assert.strictEqual(r.counts, width >= 1100 ? total : 0, 'counts beside the answers');
        assert.ok(!r.problems.length, `${r.problems.length}: ${r.problems.slice(0, 4).join('\n')}`);
        if (all) assert.strictEqual(r.unfit, 0);
      });

      test(`${width}x${height}: the reveal, with its line`, async (t) => {
        await openAt(browser, width, height);
        const r = await browser.run(`${PAGE_CODE}; checkReveals(${JSON.stringify(sets)})`);
        t.diagnostic(
          `${r.scrolled} scroll, ${r.scrolledOff} without first picks; ${r.newCues} new cues`
        );
        assert.strictEqual(r.count, total * 2);
        assert.ok(!r.problems.length, `${r.problems.length}: ${r.problems.slice(0, 4).join('\n')}`);
        if (all) assert.strictEqual(r.scrolled, 0);
        assert.ok(r.newCues <= cues, `${r.newCues} new cues`);
      });
    }
  });
}

module.exports = { fitTests };
