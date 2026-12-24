'use strict';
// The reminder of the last ten seconds on small phones. "More answers below" takes its
// place only while an answer is really hidden; otherwise the whole reminder is there.
// In Chrome, in every look. SKIPPED where it is missing.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const { skip, start } = require('./helpers/chrome');
const { sets, gameState, openAt } = require('./helpers/questions');
const { pickState } = require('./helpers/first-picks');
const { putOn } = require('./helpers/looks');

// Runs in the page.
/* eslint no-unused-vars: off */
/* global document, getComputedStyle, $, render, joined:writable, myPublicId:writable */
/* global showGame */
function checkReminders(questions) {
  joined = true;
  myPublicId = 'me';
  showGame(true);
  const problems = [];
  let n = 0;
  const look = (id, what, note) => {
    document.getAnimations().forEach((a) => a.finish());
    const top = $('actRow').getBoundingClientRect().top;
    const hidden = [...document.querySelectorAll('.answer')].some((el) =>
      [...el.children].some((part) => part.getBoundingClientRect().bottom > top + 1)
    );
    const cue = !$('moreBtn').hidden;
    const text = $('warnText');
    if (cue && !hidden) problems.push(`${id}, ${what}: the button, but every answer is visible`);
    if (!cue && hidden) problems.push(`${id}, ${what}: an answer is hidden, and no button`);
    if (!cue && !(text.getClientRects().length && text.textContent.includes(note)))
      problems.push(`${id}, ${what}: no reminder`);
    if (!cue && parseFloat(getComputedStyle(text).fontSize) < 16)
      problems.push(`${id}, ${what}: under 16px`);
  };
  for (const [set, q] of questions) {
    const choose = (i) => document.querySelectorAll('.answer input')[i].click();
    for (const size of [2, 3, 5]) {
      const note = size < 4 ? 'With only ' + size : '';
      n++;
      render(pickState('think', set, q, n, { size }));
      render(pickState('think', set, q, n, { size, seconds: 9 }));
      look(q.id, `picking, team of ${size}`, note || 'save it');
      choose(0);
      look(q.id, `not saved yet, team of ${size}`, note || 'only counts once');
    }
    render(pickState('discuss', set, q, n));
    render(pickState('discuss', set, q, n, { seconds: 9 }));
    look(q.id, 'talking, pick lost', 'Your last pick wasn’t saved.');
    choose(3);
    look(q.id, 'talking, chosen', 'only counts once');
  }
  return problems;
}

// Every fifth question, and the one where it was found.
const some = sets.flatMap(({ id, questions }) =>
  questions
    .filter((q, i) => i % 5 === 0 || (id === 'observability' && q.id.endsWith('q030')))
    .map((q) => [{ id }, q])
);

describe('the reminder of the last seconds', { skip }, () => {
  for (const name of ['primer', 'road-sign', 'plain'])
    describe(name, { concurrency: false }, () => {
      let browser;
      before(async () => {
        browser = await start();
      });
      after(() => browser && browser.stop());
      for (const [width, height] of [
        [375, 667],
        [375, 553]
      ])
        test(`${width}x${height}`, async () => {
          await openAt(browser, width, height);
          if (name !== 'primer') await putOn(browser, name);
          const problems = await browser.run(
            `${[gameState, pickState, checkReminders].join(';\n')};
            checkReminders(${JSON.stringify(some)})`
          );
          assert.ok(!problems.length, `${problems.length}: ${problems.slice(0, 5).join('\n')}`);
        });
    });
});
