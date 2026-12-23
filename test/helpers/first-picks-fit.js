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
/* global fitStep, FITS, savedPick:writable, renderAction, prev */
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
// The size is chosen when a step starts, for everything its bar will say. So the cue
// for hidden answers, which takes the place of the notes, may show only when even the
// smallest size is too big.
function checkBar(sets) {
  joined = true;
  myPublicId = 'me';
  showGame(true);
  const problems = [];
  const r = { count: 0, cues: 0, problems };
  let n = 0;
  for (const set of sets)
    for (const q of set.questions) {
      r.count++;
      const wrong = [];
      const choose = (i) => document.querySelectorAll('.answer input')[i].click();
      const look = (what, button, note) => {
        const cue = seen($('moreBtn'));
        const smaller = fitStep < FITS.length - 1; // sizes left to try
        if (cue) r.cues++;
        if (cue && smaller) wrong.push(what + ': "More answers below"');
        else if (smaller && !bar().fits) wrong.push(what + ': does not fit');
        if (button && !$('lockBtn').textContent.startsWith(button)) wrong.push(what + ': button');
        if (!cue && note && !(seen($('warnText')) && $('warnText').textContent.includes(note)))
          wrong.push(what + ': no note');
      };
      const size = 2 + (r.count % 4);
      const small = size < 4 ? 'With only ' + size : '';
      const teams = {
        A: { name: 'W'.repeat(24), score: 10 },
        B: { name: 'M'.repeat(24), score: 10 }
      };
      const off = (seconds, more = {}) =>
        render(
          gameState('question', set, q, n, {
            teams,
            deadline: Date.now() + seconds * 1000,
            ...more
          })
        );
      n++;
      off(45);
      look('off', 'Pick an answer');
      off(9);
      look('off, last seconds', 'Pick an answer', 'Agree on an answer');
      choose(3);
      look('off, last seconds, chosen', 'Lock in D', 'only counts once');
      off(9, { votes: { A: true, B: false }, ownVote: 3 });
      look('off, locked');

      for (const lost of [true, false]) {
        n++;
        render(pickState('think', set, q, n, { size }));
        if (lost) {
          look('think', 'Pick an answer');
          render(pickState('think', set, q, n, { size, seconds: 9 }));
          look('think, last seconds', 'Pick an answer', small || 'save it');
          choose(0);
          look('think, last seconds, chosen', 'Save my pick', small || 'only counts once');
          savedPick = 0; // as after the server's answer
          renderAction(prev, 'A', true);
          look('think, saved', 'Pick saved');
          choose(2);
          look('think, last seconds, changed', 'Change my pick', small || 'only counts once');
        }
        const state = lost ? 'not saved in time' : 'talking';
        const counts = { total: 4, by: [2, 1, 1, 0] };
        render(pickState('discuss', set, q, n, { counts }));
        look(state, 'Choose the team');
        render(pickState('discuss', set, q, n, { counts, seconds: 9 }));
        look(
          state + ', last seconds',
          'Choose the team',
          lost ? 'Your last pick wasn’t saved.' : 'Agree on an answer'
        );
        choose(3);
        look(state + ', last seconds, chosen', 'Lock in D', 'only counts once');
        render(pickState('discuss', set, q, n, { counts, seconds: 9, locked: true }));
        look(state + ', locked');
      }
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
const PAGE_CODE = [gameState, pickState, seen, bar, checkQuestions, checkBar, checkReveals].join(
  ';\n'
);

// Each size: width, height, whether everything has to fit, and how many reveals may
// need the "Explanation below" cue where they don't need it without first picks.
// One size per test file, so that CI can spread them over its jobs. The slowest sizes
// have a second file for the lock bar: `part` is then 'bar' in one, 'rest' in the other.
function fitTests([width, height, all, cues], part = 'all') {
  describe('first picks fit like the game without them', { skip }, () => {
    let browser;
    before(async () => {
      browser = await start();
    });
    after(() => browser && browser.stop());

    if (part !== 'bar') {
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

    if (part !== 'rest') {
      test(`${width}x${height}: every text of the lock bar`, async (t) => {
        await openAt(browser, width, height);
        const r = await browser.run(`${PAGE_CODE}; checkBar(${JSON.stringify(sets)})`);
        t.diagnostic(`"More answers below" in ${r.cues} states`);
        assert.strictEqual(r.count, total);
        assert.ok(!r.problems.length, `${r.problems.length}: ${r.problems.slice(0, 4).join('\n')}`);
        if (all) assert.strictEqual(r.cues, 0);
      });
    }
  });
}

module.exports = { fitTests };
