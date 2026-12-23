'use strict';
// Every question must be playable without scrolling: the question, its four
// answers, the clock and the lock button on screen together. Every set is drawn
// on the real player page in Chrome. SKIPPED where Chrome is missing.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, skip, until, start } = require('./helpers/chrome');

const SIZES = [
  [1280, 720],
  [1366, 768],
  [1440, 800],
  [960, 720], // next to a video call
  [390, 844]
];
const dir = path.join(ROOT, 'questions');
const sets = fs
  .readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')))
  .map(({ id, questions }) => ({ id, questions }));
const total = sets.reduce((n, s) => n + s.questions.length, 0);

// Runs in the page, with the functions of app.js.
/* global document, getComputedStyle, innerHeight, scrollY, scrollTo, render, showGame */
/* eslint no-unused-vars: off */
/* global myPublicId:writable, joined:writable */
function checkAll(sets) {
  joined = true;
  myPublicId = 'me';
  showGame(true);
  const $ = (id) => document.getElementById(id);
  const problems = [];
  let count = 0;
  let smallest = Infinity;
  for (const set of sets) {
    for (const q of set.questions) {
      count++;
      const draw = (seconds, locked) =>
        render({
          phase: 'question',
          teams: { A: { name: 'W'.repeat(24), score: 10 }, B: { name: 'M'.repeat(24), score: 10 } },
          players: [
            { id: 'me', name: 'Giulia', team: 'A' },
            { id: 'x', name: 'Tom', team: 'B' }
          ],
          votes: { A: locked, B: false },
          ownVote: locked ? 3 : null,
          winner: null,
          questionNumber: count,
          winScore: 10,
          stackId: set.id,
          stacks: [],
          deadline: Date.now() + seconds * 1000,
          timerSeconds: 60,
          current: {
            topic: q.topic,
            difficulty: q.difficulty,
            text: q.text,
            options: q.options
          }
        });
      const look = (state) => {
        const seen = (el) => el.getClientRects().length > 0;
        const box = (el) => el.getBoundingClientRect();
        const inside = (el) => box(el).top >= 0 && box(el).bottom <= innerHeight;
        const answers = [...document.querySelectorAll('.answer')];
        const act = box($('actRow')).top;
        const wrong = [];
        if (scrollY !== 0) wrong.push('scrolled');
        if (box($('qtext')).top < box(document.querySelector('.bar')).bottom)
          wrong.push('question');
        answers.forEach((a, i) => {
          const r = box(a);
          const at = document.elementFromPoint(r.x + r.width / 2, r.bottom - 3);
          if (r.bottom > act + 0.5 || !a.contains(at)) wrong.push('answer ' + 'ABCD'[i]);
          smallest = Math.min(smallest, parseFloat(getComputedStyle(a).fontSize));
        });
        if (answers.length !== 4) wrong.push(answers.length + ' answers');
        const clocks = [$('countdown'), $('actTime'), $('warn')].filter(seen);
        if (!clocks.some(inside)) wrong.push('clock');
        if (state !== 'locked' && !(seen($('lockBtn')) && inside($('lockBtn'))))
          wrong.push('button');
        if (state === 'last seconds' && !seen($('warn'))) wrong.push('no warning');
        if (wrong.length) problems.push(`${set.id} ${q.id}, ${state}: ${wrong.join(', ')}`);
      };
      scrollTo(0, 9999); // as after reading the last explanation
      draw(60, false);
      look('open');
      document.querySelectorAll('.answer input')[3].click();
      look('picked');
      draw(5, false);
      look('last seconds');
      draw(60, true);
      look('locked');
    }
  }
  return { count, smallest, problems };
}

describe('every question fits without scrolling', { skip }, () => {
  let browser;
  before(async () => {
    browser = await start();
  });
  after(() => browser && browser.stop());

  for (const [width, height] of SIZES) {
    test(`${width}x${height}`, async (t) => {
      const { send, run, url } = browser;
      await send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: false
      });
      await run('window.leaving = true');
      await send('Page.navigate', { url });
      await until(() => run(`!window.leaving && document.readyState === 'complete'`), 'the page');
      await run('document.fonts.ready.then(() => true)');
      const { count, smallest, problems } = await run(`(${checkAll})(${JSON.stringify(sets)})`);
      t.diagnostic(`${count} questions, smallest answer text ${smallest}px`);
      assert.strictEqual(count, total);
      assert.ok(smallest >= 16, `answers are at least 16px, not ${smallest}px`);
      assert.deepStrictEqual(problems, []);
    });
  }
});
