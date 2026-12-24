'use strict';
// Every question on the big screen in one look, with first picks off and on: nobody can
// scroll it, so everything has to be on the slide. One look per test file, so that CI can
// spread them over its jobs.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const { skip, start } = require('./chrome');
const { sets, total, gameState, openAt } = require('./questions');
const { pickState } = require('./first-picks');
const { putOn } = require('./looks');

// These run in the page.
/* eslint no-unused-vars: off */
/* global document, getComputedStyle, innerHeight, innerWidth, render, gameState, pickState */
/* global show, $, step, showing:writable */
function checkSlide(sets) {
  showing = true;
  show('joinScreen', false);
  show('siteFoot', false);
  show('barGame', true);
  show('displayScreen', true);
  const teams = {
    A: { name: 'W'.repeat(24), score: 10 },
    B: { name: 'M'.repeat(24), score: 10 }
  };
  const problems = [];
  const r = { count: 0, smallest: 9, problems };
  const seen = (el) => el.getClientRects().length > 0;
  for (const set of sets)
    for (const q of set.questions) {
      r.count++;
      const look = (what) => {
        const wrong = [];
        const stage = $('stage');
        if (stage.scrollHeight > stage.clientHeight || stage.scrollWidth > stage.clientWidth)
          wrong.push('does not fit');
        const root = document.documentElement;
        if (root.scrollHeight > innerHeight || root.scrollWidth > innerWidth)
          wrong.push('the page scrolls');
        const rest = document.querySelector('#teams .time');
        if (seen(rest) && rest.getBoundingClientRect().bottom > innerHeight)
          wrong.push('the team list is cut off');
        const answers = [...document.querySelectorAll('.answer')].filter(seen);
        if (!what.startsWith('result') && answers.length !== 4) wrong.push('answers missing');
        // Nothing is cut off at the edge of the card either.
        for (const el of [...answers, $('why')].filter(seen)) {
          const { left, right, bottom } = el.getBoundingClientRect();
          const box = stage.getBoundingClientRect();
          if (left < box.left || right > box.right || bottom > box.bottom) wrong.push('cut off');
        }
        r.smallest = Math.min(r.smallest, Number(stage.style.getPropertyValue('--fit')));
        if (wrong.length) problems.push(`${set.id} ${q.id}, ${what}: ${wrong.join(', ')}`);
      };
      for (const phase of ['question', 'reveal', 'gameover']) {
        // Two different wrong answers make the answers tallest.
        const teamVotes = { A: (q.correct + 1) % 4, B: (q.correct + 2) % 4 };
        const results = { A: false, B: false };
        const votes =
          phase === 'question' ? {} : { teamVotes, lastReveal: { correct: q.correct, results } };
        render(gameState(phase, set, q, r.count, { teams, ...votes }));
        look(phase === 'gameover' ? 'result' : phase);
      }
      step(1);
      look('recap');
      for (const phase of ['think', 'discuss', 'reveal', 'gameover']) {
        render(pickState(phase, set, q, r.count));
        look((phase === 'gameover' ? 'result' : phase) + ', first picks');
      }
    }
  return r;
}
const PAGE_CODE = [gameState, pickState, checkSlide].join(';\n');

function slideTests(look) {
  describe(`the big screen, ${look}`, { skip }, () => {
    let browser;
    before(async () => {
      browser = await start();
    });
    after(() => browser && browser.stop());

    for (const [width, height] of [
      [1280, 720],
      [1920, 1080]
    ])
      test(`${width}x${height}: every question fits on the slide`, async (t) => {
        await openAt(browser, width, height, 'spectate.html');
        await putOn(browser, look);
        const r = await browser.run(`${PAGE_CODE}; checkSlide(${JSON.stringify(sets)})`);
        t.diagnostic(`smallest text ${r.smallest}`);
        assert.strictEqual(r.count, total);
        assert.ok(!r.problems.length, `${r.problems.length}: ${r.problems.slice(0, 4).join('\n')}`);
      });
  });
}

module.exports = { slideTests };
