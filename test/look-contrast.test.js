'use strict';
// WCAG 2.2 AA in every look and every state, measured on the real pages: all text at
// 4.5:1 (3:1 if large), and what marks a control or a state at 3:1. In Chrome. SKIPPED
// where it is missing.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const { skip, until, start } = require('./helpers/chrome');
const { sets, gameState, openAt } = require('./helpers/questions');
const { pickState } = require('./helpers/first-picks');
const { putOn, FONTS } = require('./helpers/looks');
const q = sets.find((s) => s.id === 'git-workflow').questions[0];

// These run in the page.
/* eslint no-unused-vars: off */
/* global document, getComputedStyle, NodeFilter, scrollTo, $, show */
/* global joined:writable, myPublicId:writable, showing:writable, showGame */
const rgb = (color) => {
  const [r, g, b, a = 1] = color.match(/[\d.]+/g).map(Number);
  return { r, g, b, a };
};
function ratio(one, two) {
  const light = ({ r, g, b }) => {
    const [x, y, z] = [r, g, b]
      .map((v) => v / 255)
      .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * x + 0.7152 * y + 0.0722 * z;
  };
  const [low, high] = [light(rgb(one)), light(rgb(two))].sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
}
// The colour behind an element: its own, or that of the first box around it that has one.
function behind(el) {
  for (let box = el; box; box = box.parentElement) {
    const s = getComputedStyle(box);
    if (s.backgroundImage !== 'none') return null; // a pattern: no text on it
    const { a } = rgb(s.backgroundColor);
    if (a === 1) return s.backgroundColor;
    if (a > 0) return null;
  }
  return 'rgb(255, 255, 255)';
}
function measureAll() {
  document.getAnimations().forEach((a) => a.finish());
  const problems = [];
  let count = 0;
  const seen = (el) => el.getClientRects().length > 0;
  const need = (what, min, one, ...others) => {
    count++;
    const best = Math.max(...others.map((c) => (one && c ? ratio(one, c) : 0)));
    if (best < min) problems.push(`${what}: ${best.toFixed(2)}, ${one} on ${others}`);
  };
  const name = (el) => el.id || el.getAttribute('class') || el.tagName;

  // Every piece of text
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const el = walk.currentNode.parentElement;
    if (!walk.currentNode.data.trim() || !seen(el) || el.closest('.sr, svg, script')) continue;
    const s = getComputedStyle(el);
    const px = parseFloat(s.fontSize);
    const large = px >= 24 || (px >= 18.66 && Number(s.fontWeight) >= 700);
    const text = walk.currentNode.data.trim().slice(0, 30);
    need(`"${text}" (${name(el)})`, large ? 3 : 4.5, s.color, behind(el));
  }
  // Letters in the circles: on a white disc, or in the overlap
  for (const t of document.querySelectorAll('.sets text')) {
    if (!t.textContent || t.closest('[hidden]')) continue;
    const on = t.previousElementSibling?.matches('.disc')
      ? t.previousElementSibling
      : document.querySelector('.lens');
    need('letter ' + t.id, 4.5, getComputedStyle(t).fill, getComputedStyle(on).fill);
  }
  // Boxes: an edge or a fill that stands out from what is around them. The answers nobody
  // chose are quiet on purpose: only their text matters, and it was measured above.
  const boxes =
    '.answer:not(.plain), .primary, .small-btn, .more, .bar-btn:not(.bar-leave), .warn, .clock.soon b';
  for (const el of [...document.querySelectorAll(boxes)].filter(seen)) {
    const s = getComputedStyle(el);
    const around = behind(el.parentElement);
    const fill = behind(el);
    const edge = s.borderTopColor;
    count++;
    const best = Math.max(ratio(fill, around), ratio(edge, around));
    if (best < 3) problems.push(`the shape of ${name(el)}: ${best.toFixed(2)}`);
  }
  // States: what tells them apart is more than a pale fill
  for (const el of [...document.querySelectorAll('.answer')].filter(seen)) {
    const s = getComputedStyle(el);
    const key = getComputedStyle(el.querySelector('.key'));
    if (el.querySelector('input:checked')) {
      need('selected, its edge', 3, s.boxShadow.match(/rgba?\([^)]*\)/)[0], s.backgroundColor);
      need('selected, its letter', 3, key.backgroundColor, s.backgroundColor);
    }
    if (el.matches('.correct, .wrong'))
      need('answered, its edge', 3, s.borderTopColor, s.backgroundColor);
  }
  for (const el of [...document.querySelectorAll('.answer .icon, .warn .icon')].filter(seen))
    need('icon', 3, getComputedStyle(el).stroke, behind(el.closest('.answer, .warn')));
  // Teams: each ring and pattern against the page, or its ink edge does
  const page = getComputedStyle(document.documentElement).backgroundColor;
  const css = (selector, what) => getComputedStyle(document.querySelector(selector))[what];
  for (const [ring, a, b] of [
    ['A', '#patA rect', '#patA circle'],
    ['B', '#patB rect:first-child', '#patB rect:last-child']
  ]) {
    need('pattern of team ' + ring, 3, css(a, 'fill'), css(b, 'fill'));
    need(
      'ring of team ' + ring,
      3,
      page,
      css('.case', 'stroke'),
      css(`#row${ring} .edge`, 'stroke')
    );
  }
  // The keyboard focus
  for (const el of document.querySelectorAll('button, label.answer input')) {
    if (!seen(el) || !el.offsetParent) continue;
    el.focus({ focusVisible: true });
    const ringed = el.closest('label.answer') || el;
    const s = getComputedStyle(ringed);
    if (s.outlineStyle === 'none') problems.push('no focus ring: ' + name(el));
    else need('focus ring of ' + name(el), 3, s.outlineColor, behind(ringed.parentElement));
  }
  document.activeElement.blur();
  // The scrollbar
  const [thumb, track] = getComputedStyle(document.documentElement).scrollbarColor.match(
    /rgba?\([^)]*\)/g
  );
  need('the scrollbar', 3, thumb, track);
  count++;
  if (ratio(track, page) < 1.5) problems.push('the scrollbar track looks like the page');
  return { count, problems };
}
function openPlayer() {
  joined = true;
  myPublicId = 'me';
  showGame(true);
}
function openScreen() {
  showing = true;
  show('joinScreen', false);
  show('siteFoot', false);
  show('barGame', true);
  show('displayScreen', true);
}
const PAGE_CODE = [
  `var rgb = ${rgb}`,
  ratio,
  behind,
  measureAll,
  gameState,
  pickState,
  openPlayer,
  openScreen
].join(';\n');

const draw = (phase, more = '{}') =>
  `render(gameState('${phase}', { id: 'x' }, ${JSON.stringify(q)}, 1, ${more}))`;
const pick = (step, more = '{}') =>
  `render(pickState('${step}', { id: 'x' }, ${JSON.stringify(q)}, 2, ${more}))`;
const choose = `document.querySelectorAll('.answer input')[1].click()`;
const soon = '{ deadline: Date.now() + 8000 }';
const same = `{ teamVotes: { A: ${q.correct}, B: ${q.correct} } }`;
const online = `Object.defineProperty(socket, 'connected', { get: () => true, configurable: true })`;

const PLAYER = {
  lobby: draw('login'),
  'teams drawn': draw('ready'),
  open: draw('question'),
  selected: choose,
  'last 10 seconds, selected': draw('question', soon),
  'last 10 seconds': `${draw('login')}; ${draw('question', soon)}`,
  locked: draw('question', '{ votes: { A: true, B: false }, ownVote: 1 }'),
  'asking to leave': `askLeave(true)`,
  'connection lost': `askLeave(false); show('conn', true)`,
  'correct and wrong': `show('conn', false); ${draw('reveal')}`,
  'both the same': draw('reveal', same),
  'final result': draw('gameover'),
  tie: draw('gameover', '{ winner: null }'),
  'picking alone': pick('think'),
  'a first pick, selected': choose,
  'picking alone, last seconds': pick('think', '{ seconds: 8 }'),
  'talking, with the counts': pick('discuss'),
  'talking, selected': choose,
  'talking, last seconds': pick('discuss', '{ seconds: 8 }'),
  'talking, locked': pick('discuss', '{ locked: true }'),
  'first picks, the answer': pick('reveal'),
  'first picks, final result': pick('gameover')
};
const SCREEN = {
  lobby: draw('login'),
  'teams drawn': draw('ready'),
  question: draw('question'),
  'last 10 seconds': draw('question', soon),
  'one locked': draw('question', '{ votes: { A: true, B: false } }'),
  'connection lost': `show('conn', true)`,
  'correct and wrong': `show('conn', false); ${draw('reveal')}`,
  'final result': draw('gameover'),
  recap: 'step(1)',
  'picking alone': pick('think'),
  talking: pick('discuss'),
  'first picks, the answer': pick('reveal')
};

describe('contrast in every look', { skip }, () => {
  let browser;
  before(async () => {
    browser = await start();
    await browser.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  });
  after(() => browser && browser.stop());

  for (const look of Object.keys(FONTS))
    for (const [page, states, width, height] of [
      ['', PLAYER, 1280, 720],
      ['', PLAYER, 390, 844],
      ['spectate.html', SCREEN, 1280, 720]
    ])
      test(`${look}, ${page || 'player'}, ${width}x${height}`, async (t) => {
        await openAt(browser, width, height, page);
        await putOn(browser, look);
        await browser.run(`${PAGE_CODE}; ${online}; ${page ? 'openScreen' : 'openPlayer'}()`);
        const problems = [];
        let count = 0;
        for (const [state, code] of Object.entries(states)) {
          await browser.run(code + '; true');
          const r = await browser.run('measureAll()');
          count += r.count;
          problems.push(...r.problems.map((p) => `${state}: ${p}`));
        }
        t.diagnostic(`${count} pairs of colours`);
        assert.deepStrictEqual([...new Set(problems)], []);
      });

  test('under the mouse too', async () => {
    for (const look of Object.keys(FONTS)) {
      await openAt(browser, 1280, 720);
      await putOn(browser, look);
      await browser.run(`${PAGE_CODE}; ${online}; openPlayer(); ${draw('question')}; ${choose}`);
      for (const selector of ['.answer', '.answer:has(:checked)', '#lockBtn', '#soundToggle']) {
        const at = await browser.run(`(() => {
          scrollTo(0, 0); // looking at the focus may have scrolled
          const r = document.querySelector('${selector}').getBoundingClientRect();
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        })()`);
        await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
        const over = `document.querySelector('${selector}').matches(':hover')`;
        await until(() => browser.run(over), `${look}, the mouse over ${selector}`, 4000);
        const { problems } = await browser.run('measureAll()');
        assert.deepStrictEqual(problems, [], `${look}, ${selector}`);
      }
    }
  });
});
