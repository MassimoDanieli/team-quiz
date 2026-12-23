'use strict';
// "Made by Max Danieli": in the footer of every page, and on the big screen's final
// result. It must never show during a question, move anything or make a page scroll.
// In Chrome. SKIPPED where Chrome is missing.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const { skip, start } = require('./helpers/chrome');
const { sets, total, gameState, openAt } = require('./helpers/questions');

const PAGES = ['index', 'host', 'guide', 'tech', 'admin'];
const SIZES = [
  [1280, 720],
  [700, 800],
  [390, 844],
  [375, 667],
  [320, 568]
];
const REPO = 'https://github.com/MassimoDanieli/team-quiz';

// These run in the page.
/* eslint no-unused-vars: off */
/* global document, getComputedStyle, render, gameState, show, step */
/* global showing:writable, joined:writable, myPublicId:writable, showGame */
const made = () => document.querySelector('.made');
function seen(el) {
  return !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible';
}
function textBox(el) {
  const range = document.createRange();
  range.selectNodeContents(el);
  return range.getBoundingClientRect();
}
function contrast(el) {
  const light = (color) => {
    const [r, g, b] = color.match(/[\d.]+/g).map((n) => {
      const c = n / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [a, b] = [
    light(getComputedStyle(el).color),
    light(getComputedStyle(document.documentElement).backgroundColor)
  ].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}
// Where everything is, with the signature and with the footer as it was without it.
function layout(selector) {
  const root = document.documentElement;
  const look = () => ({
    scrolls: root.scrollHeight > root.clientHeight,
    height: root.scrollHeight,
    sideways: root.scrollWidth > root.clientWidth,
    places: [...document.querySelectorAll(selector)]
      .filter((el) => el.getClientRects().length && !made().contains(el))
      .map((el) => {
        const r = el.getBoundingClientRect();
        return [el.tagName, el.id, r.x, r.y, r.width, r.height].join(' ');
      })
  });
  const signed = look();
  const foot = document.querySelector('.site-foot');
  made().style.display = 'none';
  foot.style.cssText = 'margin-top: 0; padding-bottom: 0.75rem';
  const plain = look();
  made().style.display = '';
  foot.style.cssText = '';
  return { signed, plain };
}
const PAGE_CODE = [seen, textBox, contrast, layout].join(';\n') + `;const made = ${made};`;

describe('signature', { skip }, () => {
  let browser, run;
  before(async () => {
    browser = await start();
    run = browser.run;
  });
  after(() => browser && browser.stop());

  async function open(page, width, height) {
    // The guide and the technical overview have no connection to close.
    await openAt(browser, width, height, page + '.html');
    await run(PAGE_CODE);
  }

  for (const page of PAGES) {
    test(`${page}: at the end of the footer, moving nothing`, async () => {
      for (const [width, height] of SIZES) {
        const what = `${width}x${height}`;
        await open(page, width, height);
        const r = await run(`(() => {
          if (!seen(made())) return null;
          const link = made().querySelector('a');
          const other = document.querySelector('.site-foot nav a:not([aria-current])');
          const style = (el) => { const s = getComputedStyle(el); return [s.color, s.fontFamily, s.fontSize, s.fontWeight].join(); };
          const foot = document.querySelector('.site-foot');
          const inner = foot.getBoundingClientRect().right - parseFloat(getComputedStyle(foot).paddingRight);
          const last = [...document.querySelectorAll('.site-foot nav a')].pop();
          return { text: link.textContent, href: link.href, same: style(link) === style(other), contrast: contrast(link),
            fromRight: inner - textBox(link).right, left: textBox(link).left - textBox(document.querySelector('.site-foot nav a')).left,
            gap: textBox(link).top - textBox(last).top, lines: Math.round(textBox(link).height / 24) };
        })()`);
        assert.ok(r, 'the signature is there: ' + what);
        assert.deepStrictEqual([r.text, r.href], ['Made by Max Danieli', REPO], what);
        assert.ok(r.same, 'same font and colour as the footer: ' + what);
        assert.ok(r.contrast >= 4.5, 'readable: ' + what);
        assert.strictEqual(r.lines, 1, what);
        if (width >= 640) {
          assert.ok(Math.abs(r.fromRight) < 1, 'at the right end: ' + what);
          assert.ok(Math.abs(r.gap) < 1, 'on the same line as the links: ' + what);
        } else {
          assert.ok(Math.abs(r.left) < 1 && r.gap > 16, 'on its own line below: ' + what);
        }
        const { signed, plain } = await run(`layout('.bar *, main *')`);
        assert.ok(signed.places.length > 5, what);
        assert.ok(signed.height <= plain.height, 'the page is not longer: ' + what);
        assert.deepStrictEqual(
          signed,
          { ...plain, height: signed.height },
          'nothing moves or starts to scroll: ' + what
        );
      }
    });
  }

  test('never during a question', async () => {
    const q = JSON.stringify(sets[0].questions[0]);
    for (const page of ['index', 'host']) {
      await open(page, 1280, 720);
      await run(
        `${gameState}; ${
          page === 'index'
            ? `joined = true; myPublicId = 'me'; showGame(true)`
            : `show('hostLogin', false); show('hostApp', true)`
        }`
      );
      const at = (phase) =>
        run(`render(gameState('${phase}', { id: 'x' }, ${q}, 1)); seen(made())`);
      if (page === 'host') assert.strictEqual(await at('ready'), true);
      assert.strictEqual(await at('question'), false, page);
      if (page === 'host') assert.strictEqual(await at('reveal'), true);
    }
  });

  test('big screen: only with the final result, on nothing else', async () => {
    for (const [width, height] of [
      [1280, 720],
      [1920, 1080],
      [960, 720],
      [390, 844]
    ]) {
      const what = `${width}x${height}`;
      await open('spectate', width, height);
      assert.strictEqual(await run(`seen(made())`), false, 'join page: ' + what);
      const r = await run(`(() => { ${gameState};
        showing = true; show('joinScreen', false); show('siteFoot', false); show('displayScreen', true);
        const root = document.documentElement;
        const problems = [];
        let count = 0;
        const wrong = (q, text) => problems.push(q.id + ': ' + text);
        for (const set of ${JSON.stringify(sets)})
          for (const q of set.questions) {
            count++;
            if (count === 1)
              for (const phase of ['login', 'ready', 'question', 'reveal']) {
                render(gameState(phase, set, q, 1));
                if (seen(made())) wrong(q, 'shown in ' + phase);
              }
            render(gameState('gameover', set, q, count));
            if (!seen(made()) || made().querySelector('a')) { wrong(q, 'not shown as plain text'); continue; }
            const m = textBox(made());
            if (root.clientWidth - m.right > root.clientWidth * 0.08 || m.bottom + scrollY > root.scrollHeight || root.scrollHeight - m.bottom - scrollY > 40)
              wrong(q, 'not at the bottom right');
            if (parseFloat(getComputedStyle(made()).fontSize) < 12) wrong(q, 'too small');
            if (contrast(made()) < 4.5) wrong(q, 'contrast');
            for (const el of document.querySelectorAll('.winner, #lastQ, #steps button')) {
              if (!el.getClientRects().length) continue;
              const b = el.getBoundingClientRect();
              if (m.left < b.right && m.right > b.left && m.top < b.bottom && m.bottom > b.top) wrong(q, 'over ' + (el.id || el.className));
            }
            const { signed, plain } = layout('.bar *, .stage, .stage *');
            if (JSON.stringify(signed) !== JSON.stringify(plain)) wrong(q, 'something moves');
            const stage = document.getElementById('stage');
            if (${width >= 960} && (signed.scrolls || stage.scrollHeight > stage.clientHeight)) wrong(q, 'scrolls');
          }
        step(1);
        if (seen(made())) problems.push('shown in the recap');
        return { count, problems: problems.length, some: problems.slice(0, 4) };
      })()`);
      assert.deepStrictEqual(r, { count: total, problems: 0, some: [] }, what);
    }
  });
});
