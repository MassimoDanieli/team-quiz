'use strict';
// On small phones a question may not fit. Whenever the lock bar hides an answer,
// the "More answers below" cue must say so. SKIPPED where Chrome is missing.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const { skip, until, start } = require('./helpers/chrome');
const { sets, total, drawQuestion, openAt } = require('./helpers/questions');

const SMALL = [
  [375, 667],
  [360, 740],
  [844, 390],
  [375, 553], // the same phones, with the browser's own bars
  [844, 340]
];

// Runs in the page.
/* eslint no-unused-vars: off */
/* global myPublicId:writable, joined:writable */
/* global document, getComputedStyle, innerHeight, innerWidth, dispatchEvent, scrollTo, showGame */
function checkCue(sets) {
  joined = true;
  myPublicId = 'me';
  showGame(true);
  const $ = (id) => document.getElementById(id);
  const box = (el) => el.getBoundingClientRect();
  const seen = (el) =>
    el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible';
  const problems = [];
  let count = 0;
  let cues = 0;
  let smallest = Infinity;
  const scrollAnswers = (y) => {
    scrollTo(0, y);
    dispatchEvent(new Event('scroll')); // the real one comes a frame later
  };
  for (const set of sets) {
    for (const q of set.questions) {
      for (const state of ['open', 'picked', 'last seconds', 'locked']) {
        count++; // a new question each time, so the cue starts afresh
        drawQuestion(set, q, count, state === 'last seconds' ? 5 : 60, state === 'locked');
        if (state === 'picked') document.querySelectorAll('.answer input')[0].click();
        document.getAnimations().forEach((a) => a.finish());
        const wrong = [];
        const answers = [...document.querySelectorAll('.answer')];
        const act = $('actRow');
        const covered = () =>
          answers.filter((a) => [...a.children].some((c) => box(c).bottom > box(act).top + 1));
        const cue = $('moreBtn');
        smallest = Math.min(
          smallest,
          ...answers.map((a) => parseFloat(getComputedStyle(a).fontSize))
        );
        if (covered().length && !seen(cue)) wrong.push('an answer is hidden without a cue');
        if (seen(cue)) {
          cues++;
          const c = box(cue);
          const bar = box(act);
          if (
            c.top < bar.top ||
            c.bottom > bar.bottom ||
            c.bottom > innerHeight ||
            c.right > innerWidth
          )
            wrong.push('the cue is outside the lock bar');
          for (const id of ['lockBtn', 'actTime', 'actHint', 'warn']) {
            const o = box($(id));
            if (
              seen($(id)) &&
              c.left < o.right &&
              c.right > o.left &&
              c.top < o.bottom &&
              c.bottom > o.top
            )
              wrong.push('the cue covers ' + id);
          }
          if (!cue.contains(document.elementFromPoint(c.x + c.width / 2, c.y + c.height / 2)))
            wrong.push('something covers the cue');
          if (state === 'open' || state === 'picked') {
            if (!covered().length) wrong.push('a cue with nothing hidden');
            act.removeAttribute('data-more');
            cue.hidden = true;
            if (Math.abs(box(act).height - bar.height) > 0.5)
              wrong.push('the cue makes the bar taller');
            cue.hidden = false;
            act.setAttribute('data-more', 'instead');
          }
          scrollAnswers(9999);
          if (seen(cue)) wrong.push('the cue stays after scrolling');
          if (covered().length) wrong.push('an answer stays hidden after scrolling');
          scrollAnswers(0);
          if (seen(cue)) wrong.push('the cue comes back');
        }
        if (wrong.length) problems.push(`${set.id} ${q.id}, ${state}: ${wrong.join(', ')}`);
      }
    }
  }
  return { count, cues, smallest, problems };
}

describe('more answers below', { skip }, () => {
  let browser;
  before(async () => {
    browser = await start();
  });
  after(() => browser && browser.stop());

  for (const [width, height] of SMALL) {
    test(`${width}x${height}: a cue whenever the lock bar hides an answer`, async (t) => {
      await openAt(browser, width, height);
      const { count, cues, smallest, problems } = await browser.run(
        `${drawQuestion};(${checkCue})(${JSON.stringify(sets)})`
      );
      t.diagnostic(`${cues} cues in ${count} drawings, smallest answer text ${smallest}px`);
      assert.strictEqual(count, total * 4);
      assert.ok(smallest >= 16);
      if (height === 340 || height === 553) assert.ok(cues > 0, 'the cue was really tested');
      assert.deepStrictEqual(problems, []);
    });
  }

  for (const locked of [false, true]) {
    test(`the cue with a keyboard and a screen reader, ${locked ? 'locked' : 'open'}`, async () => {
      const { send, run } = browser;
      const set = sets.find((s) => s.id === 'security');
      const q = set.questions.find((x) => x.id === 'q086'); // the longest answers
      const key = async (name, code, text) => {
        for (const type of ['keyDown', 'keyUp'])
          await send('Input.dispatchKeyEvent', {
            type,
            key: name,
            code: name,
            windowsVirtualKeyCode: code,
            ...(text && type === 'keyDown' ? { text } : {})
          });
      };
      const cue = () => run(`!!document.getElementById('moreBtn').getClientRects().length`);
      const focused = () =>
        run(`(() => { const a = document.activeElement.closest('.answer');
          return a ? [...document.querySelectorAll('.answer')].indexOf(a) : document.activeElement.id; })()`);
      const draw = async () => {
        await openAt(browser, 375, 553);
        await run(`${drawQuestion}; joined = true; myPublicId = 'me'; showGame(true);
          drawQuestion(${JSON.stringify(set)}, ${JSON.stringify(q)}, 1, 60, ${locked});
          document.getElementById('qtext').focus()`);
        assert.ok(await cue(), 'the cue is there');
        for (let i = 0; i < 4 && (await focused()) !== 'moreBtn'; i++) await key('Tab', 9);
        assert.strictEqual(await focused(), 'moreBtn', 'Tab reaches it');
      };

      await draw();
      const { nodes } = await send('Accessibility.getFullAXTree');
      const names = nodes.filter((n) => !n.ignored && n.role.value === 'button');
      assert.ok(
        names.some((n) => n.name.value === 'More answers below'),
        'a named button'
      );
      await key('Enter', 13, '\r');
      await until(async () => !(await cue()), 'Enter scrolls and the cue goes');
      const at = await focused();
      assert.ok(at > 0 && at <= 3, 'focus is on the first answer that was hidden, not on ' + at);
      assert.strictEqual(await run(`document.querySelectorAll('.answer :checked').length`), 0);

      if (!locked) {
        await draw(); // moving through the answers instead
        await run(`document.querySelector('.answer input').focus()`);
        for (let i = 0; i < 3; i++) await key('ArrowDown', 40);
        assert.strictEqual(await focused(), 3);
        await until(async () => !(await cue()), 'the cue goes when answer D has the focus');
      }

      await draw(); // scrolling with the keys instead
      await key('End', 35);
      await until(async () => !(await cue()), 'the cue goes after scrolling');
      assert.ok((await focused()) >= 0, 'focus is not lost');
    });
  }
});
