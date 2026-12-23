'use strict';
// "… chose this" stays inside the border of its answer, however long the team's
// name is: player page, host panel and big screen, with the recap.
// In Chrome. SKIPPED where Chrome is missing.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const { skip, start } = require('./helpers/chrome');
const { sets, gameState, openAt } = require('./helpers/questions');

const SIZES = [
  [320, 568],
  [390, 844],
  [768, 1024],
  [1100, 700],
  [1280, 720],
  [1440, 900],
  [1920, 1080]
];
// 24 characters, the most a name can have.
const NAMES = [
  ['W'.repeat(24), 'M'.repeat(24)],
  ['WWWWWWW MMMMMMM WWWWWWWW', 'The Incredible Moustache']
];
const some = sets.map((s) => ({ id: s.id, questions: s.questions.filter((_, i) => i % 6 === 0) }));

// These run in the page.
/* eslint no-unused-vars: off */
/* global document, getComputedStyle, render, gameState, show, step, showGame */
/* global showing:writable, joined:writable, myPublicId:writable */
function openPage(page) {
  if (page === 'index') {
    joined = true;
    myPublicId = 'nobody'; // a watcher reads both names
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
function crossing(box, part) {
  let found = '';
  let n = 0;
  for (const outer of document.querySelectorAll(box)) {
    if (!outer.getClientRects().length) continue;
    const o = outer.getBoundingClientRect();
    const edge = (side) => parseFloat(getComputedStyle(outer)['border' + side + 'Width']);
    for (const el of outer.querySelectorAll(part)) {
      n++;
      const range = document.createRange();
      range.selectNodeContents(el);
      const r = range.getBoundingClientRect();
      if (
        r.left < o.left + edge('Left') - 0.5 ||
        r.right > o.right - edge('Right') + 0.5 ||
        r.top < o.top + edge('Top') - 3 || // the line box, not the letters
        r.bottom > o.bottom - edge('Bottom') + 3
      )
        found = `"${el.textContent}" ${Math.round(r.right - o.right)}px`;
    }
  }
  return { found, n };
}
function checkNames(sets, names, page) {
  const problems = [];
  let seen = 0;
  const look = (what, box, part) => {
    const { found, n } = crossing(box, part);
    seen += n;
    if (found) problems.push(`${what}: ${found}`);
  };
  let number = 0;
  for (const [a, b] of names)
    for (const set of sets)
      for (const q of set.questions)
        for (const same of [false, true]) {
          number++;
          const teams = { A: { name: a, score: 1 }, B: { name: b, score: 3 } };
          const wrong = (q.correct + 1) % 4;
          const more = { teams, teamVotes: { A: wrong, B: same ? wrong : q.correct } };
          render(gameState('reveal', set, q, number, more));
          look(`${set.id} ${q.id}`, '.answer', '.tag');
          if (q !== set.questions[0]) continue;
          render(gameState('gameover', set, q, number, more));
          if (page === 'spectate') {
            step(1);
            look(`${set.id} ${q.id}, recap`, '.answer', '.tag');
          } else look(`${set.id} ${q.id}, recap`, '.ropt', '.chip');
        }
  return { seen, count: problems.length, some: problems.slice(0, 3) };
}

describe('long team names', { skip }, () => {
  let browser;
  before(async () => {
    browser = await start();
  });
  after(() => browser && browser.stop());

  for (const page of ['index', 'host', 'spectate'])
    for (const [width, height] of SIZES)
      test(`${page}, ${width}x${height}: inside the answer's border`, async () => {
        await openAt(browser, width, height, page + '.html');
        const r = await browser.run(`${[gameState, openPage, crossing, checkNames].join(';\n')};
          openPage('${page}');
          checkNames(${JSON.stringify(some)}, ${JSON.stringify(NAMES)}, '${page}')`);
        assert.ok(r.seen > 500, 'names were checked');
        assert.deepStrictEqual([r.count, r.some], [0, []]);
      });
});
