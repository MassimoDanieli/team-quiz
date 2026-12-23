'use strict';
// On a very slow network a page is only as quick as its files are small: the
// connection library is the minified one, and nginx compresses styles and scripts.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, skip, start } = require('./helpers/chrome');
const { openAt } = require('./helpers/questions');

describe('page weight', () => {
  test('nginx compresses styles and scripts, and not only HTML', () => {
    const setup = fs.readFileSync(path.join(ROOT, 'infra', 'setup.sh'), 'utf8');
    const types = (setup.match(/^\s*gzip_types ([^;]*);/m) || ['', ''])[1].split(' ');
    for (const type of ['text/css', 'application/javascript', 'text/javascript'])
      assert.ok(types.includes(type), type);
  });
});

describe('page weight, in Chrome', { skip }, () => {
  let browser;
  before(async () => {
    browser = await start();
    await browser.send('Network.enable');
    await browser.send('Network.setCacheDisabled', { cacheDisabled: true });
  });
  after(() => browser && browser.stop());

  for (const page of ['index', 'host', 'admin', 'spectate'])
    test(`${page}: a small connection library that works`, async () => {
      await openAt(browser, 1280, 720, page + '.html');
      const [size, works] = await browser.run(`(() => {
        const [lib] = performance.getEntriesByType('resource')
          .filter((e) => /\\/socket\\.io[^/]*\\.js$/.test(e.name));
        return [lib.encodedBodySize, typeof io === 'function'];
      })()`);
      assert.ok(works);
      assert.ok(size > 0 && size < 20000, `${size} bytes`);
    });
});
