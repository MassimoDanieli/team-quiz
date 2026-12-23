'use strict';
// No page may ever scroll sideways, and long code names break where a reader
// would break them. Every question is drawn on the player page, the host panel
// and the big screen: open, revealed, and in the recap. SKIPPED without Chrome.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const { skip, start } = require('./helpers/chrome');
const { sets, total, gameState, openAt } = require('./helpers/questions');

const PHONES = [
  [390, 844],
  [375, 667]
];
const LONG = 'W'.repeat(24); // the longest name a team or a player can have

// These run in the page.
/* eslint no-unused-vars: off */
/* global document, getComputedStyle, NodeFilter, render, show, step, prev:writable */
/* global showing:writable, joined:writable, myPublicId:writable, showGame, gameState */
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
function widthProblem() {
  const root = document.documentElement;
  if (root.scrollWidth > root.clientWidth)
    return `page ${root.scrollWidth - root.clientWidth}px too wide`;
  for (const el of document.querySelectorAll(
    '.question, .answer .txt, #why, #verdict, .rtext, .rtxt, .rwhy, #lastText, #lastAnswer, #lastWhy'
  )) {
    if (!el.getClientRects().length) continue;
    const range = document.createRange();
    range.selectNodeContents(el);
    const box = el.parentElement.getBoundingClientRect();
    if (range.getBoundingClientRect().right > box.right + 1)
      return `text out of its box: ${el.id || el.className}`;
  }
  return '';
}
// A line may end inside a long word only after a separator or before a capital.
function badBreak() {
  for (const el of document.querySelectorAll(
    '.question, .answer .txt, #why, .rtext, .rtxt, .rwhy'
  )) {
    if (!el.getClientRects().length) continue;
    const chars = [];
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walk.nextNode())
      [...walk.currentNode.data].forEach((c, i) => chars.push([c, walk.currentNode, i]));
    if (!/\S{16}/.test(el.textContent)) continue;
    const top = ([, node, i]) => {
      const range = document.createRange();
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      return range.getBoundingClientRect().bottom;
    };
    for (let i = 1; i < chars.length; i++) {
      const [a, b] = [chars[i - 1][0], chars[i][0]];
      if (!/\w/.test(a) || !/\w/.test(b) || a === '_' || (/[a-z0-9]/.test(a) && /[A-Z]/.test(b)))
        continue;
      if (Math.abs(top(chars[i]) - top(chars[i - 1])) > 6)
        return `"${el.textContent.slice(Math.max(0, i - 12), i)}|${el.textContent.slice(i, i + 8)}"`;
    }
  }
  return '';
}
function checkPhase(sets, phase, breaks) {
  const problems = [];
  let count = 0;
  for (const set of sets)
    for (const q of set.questions) {
      count++;
      render(gameState(phase, set, q, count));
      const wrong = widthProblem() || (breaks && badBreak());
      if (wrong) problems.push(`${set.id} ${q.id}, ${phase}: ${wrong}`);
    }
  return { count, problems };
}
function checkRecap(sets, page, breaks) {
  const problems = [];
  let count = 0;
  for (const set of sets) {
    const history = set.questions.map((q, i) => gameState('gameover', set, q, i + 1).history[0]);
    count += history.length;
    render(gameState('ready', set, set.questions[0], 1)); // the recap is drawn once per match
    render(gameState('gameover', set, set.questions.at(-1), history.length, { history }));
    const look = (what) => {
      const wrong = widthProblem() || (breaks && badBreak());
      if (wrong) problems.push(`${set.id} ${what}, recap: ${wrong}`);
    };
    look('result');
    if (page === 'spectate')
      history.forEach((h) => {
        step(1);
        look(h.id);
      });
  }
  return { count, problems };
}
const PAGE_CODE = [gameState, openPage, widthProblem, badBreak, checkPhase, checkRecap].join(';\n');

describe('no page scrolls sideways', { skip }, () => {
  let browser;
  before(async () => {
    browser = await start();
  });
  after(() => browser && browser.stop());

  const report = (problems) =>
    `${problems.length} problems, such as:\n${problems.slice(0, 5).join('\n')}`;

  test('a screen reader gets every long word in one piece', async () => {
    await openAt(browser, 375, 667);
    await browser.run(`${PAGE_CODE}; openPage('index')`);
    const plain = (text) => text.replace(/\s+/g, ' ').trim();
    let n = 0;
    for (const set of sets)
      for (const q of set.questions) {
        if (!/\S{16}/.test([q.text, ...q.options].join(' '))) continue;
        await browser.run(
          `render(gameState('question', { id: 'x' }, ${JSON.stringify(q)}, ${++n}))`
        );
        const { nodes } = await browser.send('Accessibility.getFullAXTree');
        const names = nodes.filter((x) => !x.ignored && x.name).map((x) => plain(x.name.value));
        assert.ok(names.includes(plain(q.text)), `${set.id} ${q.id}: the question`);
        q.options.forEach((opt, i) =>
          assert.ok(names.includes('ABCD'[i] + ' ' + plain(opt)), `${set.id} ${q.id}: ${opt}`)
        );
      }
    assert.ok(n > 50, 'there were long words to check');
  });

  for (const page of ['index', 'host', 'spectate']) {
    for (const [width, height] of PHONES) {
      test(`${page}, ${width}x${height}: question, reveal and recap`, async () => {
        await openAt(browser, width, height, page + '.html');
        await browser.run(`${PAGE_CODE}; openPage('${page}')`);
        for (const phase of ['question', 'reveal']) {
          const r = await browser.run(
            `checkPhase(${JSON.stringify(sets)}, '${phase}', ${page === 'index'})`
          );
          assert.strictEqual(r.count, total);
          assert.ok(!r.problems.length, report(r.problems));
        }
        const r = await browser.run(
          `checkRecap(${JSON.stringify(sets)}, '${page}', ${page === 'index'})`
        );
        assert.strictEqual(r.count, total);
        assert.ok(!r.problems.length, report(r.problems));
      });
    }

    test(`${page}: the longest names, in every phase`, async () => {
      for (const width of [320, 375, 700, 1280]) {
        await openAt(browser, width, 667, page + '.html');
        await browser.run(`${PAGE_CODE}; openPage('${page}')`);
        const problems = await browser.run(`(() => {
          const set = ${JSON.stringify(sets[0])};
          const teams = { A: { name: '${LONG}', score: 10 }, B: { name: '${LONG.replace(/W/g, 'M')}', score: 10 } };
          return ['login', 'ready', 'question', 'reveal', 'gameover'].map((phase) => {
            const players = ['me', 'x'].map((id, i) => ({
              id, name: '${LONG}', team: phase === 'login' ? null : 'AB'[i]
            }));
            render(gameState(phase, set, set.questions[0], 1, { teams, players }));
            const root = document.documentElement;
            const over = root.scrollWidth - root.clientWidth;
            return over > 0 ? phase + ' ' + over + 'px too wide' : '';
          }).filter(Boolean);
        })()`);
        assert.deepStrictEqual(problems, [], `${width}px`);
      }
    });
  }
});
