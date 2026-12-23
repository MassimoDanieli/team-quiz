'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const PUBLIC = path.join(__dirname, '..', 'public');

test('every page links the same icons, and the files exist', () => {
  const pages = fs.readdirSync(PUBLIC).filter((f) => f.endsWith('.html'));
  assert.ok(pages.length >= 6);
  for (const page of pages) {
    const html = fs.readFileSync(path.join(PUBLIC, page), 'utf8');
    const icons = [...html.matchAll(/<link rel="icon" href="\/([^"]+)"/g)].map((m) => m[1]);
    assert.deepStrictEqual(icons, ['favicon.ico', 'favicon.svg'], page);
  }
  assert.match(fs.readFileSync(path.join(PUBLIC, 'favicon.svg'), 'utf8'), /^<svg /);
  // An .ico file starts with these four bytes.
  const ico = fs.readFileSync(path.join(PUBLIC, 'favicon.ico'));
  assert.deepStrictEqual([...ico.subarray(0, 4)], [0, 0, 1, 0]);
});
