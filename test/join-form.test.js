'use strict';
// The Join button is on screen without scrolling, also on small phones.
// In Chrome. SKIPPED where Chrome is missing.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const { skip, start } = require('./helpers/chrome');
const { openAt } = require('./helpers/questions');

const SIZES = [
  [375, 667],
  [360, 740],
  [390, 844],
  [1280, 720],
  [1366, 768]
];

describe('the join form', { skip }, () => {
  let browser;
  before(async () => {
    browser = await start();
  });
  after(() => browser && browser.stop());

  for (const [width, height] of SIZES) {
    test(`${width}x${height}: the Join button without scrolling`, async (t) => {
      await openAt(browser, width, height);
      const r = await browser.run(`(() => {
        const box = (id) => document.getElementById(id).getBoundingClientRect();
        const size = (el) => parseFloat(getComputedStyle(el).fontSize);
        const parts = [...document.querySelectorAll('.join form :is(label, input, button, p)')];
        return {
          end: box('joinBtn').bottom,
          button: box('joinBtn').height,
          field: box('codeInput').height,
          smallest: Math.min(...parts.map(size)),
          sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth
        };
      })()`);
      t.diagnostic(`the button ends at ${Math.round(r.end)}`);
      assert.ok(r.end + 4 <= height, `the button ends at ${Math.round(r.end)} of ${height}`);
      assert.ok(r.button >= 44 && r.field >= 44, 'easy to tap');
      assert.ok(r.smallest >= 16, 'readable');
      assert.strictEqual(r.sideways, false);
    });
  }
});
