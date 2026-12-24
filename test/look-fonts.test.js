'use strict';
// A look is measured with its own font, never with another copy. A font that is also
// installed on the computer must not count as loaded, and a font that comes late must
// leave everything on screen. In Chrome. SKIPPED where it is missing.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, skip, until, start } = require('./helpers/chrome');
const { sets, gameState, openAt } = require('./helpers/questions');

const FILES = { 'road-sign': 'overpass', plain: 'inter' };

test('our fonts have names that no installed font has, and only our files', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public', 'play.css'), 'utf8');
  const faces = [...css.matchAll(/@font-face \{ font-family: '?([^;']+)'?;.*?src: ([^;]+);/g)];
  assert.strictEqual(faces.length, 18);
  for (const [, name, src] of faces)
    if (name.endsWith(' Fallback')) assert.doesNotMatch(src, /url\(/, name);
    else {
      assert.match(name, /^Quiz /);
      assert.match(src, /^url\('\/fonts\/[\w-]+\.woff2'\) format\('woff2'\)$/, name);
    }
  for (const [, first] of css.matchAll(/--font: '?([^,']+)/g)) assert.match(first, /^Quiz /);
});

/* global window */
// Runs in the page first: Chrome's answer on a computer with these fonts installed.
function installed() {
  const { check } = window.FontFaceSet.prototype;
  window.FontFaceSet.prototype.check = function (font, text) {
    const name = font.replace(/^\d+ 1em /, '').replace(/['"]/g, '');
    return ['Andika', 'Overpass', 'Inter'].includes(name) || check.call(this, font, text);
  };
}

describe('fonts that come late', { skip }, () => {
  let browser, run, send;
  let held = null;
  before(async () => {
    browser = await start((m) => {
      if (m.method !== 'Fetch.requestPaused') return;
      const { requestId, request } = m.params;
      if (held && /\/(overpass|inter)-/.test(request.url)) held.push(requestId);
      else send('Fetch.continueRequest', { requestId }).catch(() => {});
    });
    ({ run, send } = browser);
    await send('Network.enable');
    await send('Network.setCacheDisabled', { cacheDisabled: true });
    await send('Fetch.enable', { patterns: [{ urlPattern: '*/fonts/*' }] });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${installed})()` });
  });
  after(() => browser && browser.stop());

  const release = async () => {
    const list = held;
    held = null;
    for (const requestId of list) await send('Fetch.continueRequest', { requestId });
  };
  const look = () => run(`document.documentElement.dataset.look || 'primer'`);
  const frame = () =>
    run('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))');
  const arrived = async (name) => {
    const done = `[...document.fonts].filter((f) => f.status === 'loaded' &&
      new RegExp('${FILES[name]}"?$', 'i').test(f.family)).length === 2`;
    await until(() => run(done), 'the font');
    await frame();
  };
  const question = (id, n) => {
    const set = sets.find((s) => s.id === id);
    return [{ id }, set.questions.find((q) => q.id.endsWith(n))];
  };
  const reveal = ([set, q], more = {}) =>
    `render(gameState('reveal', ${JSON.stringify(set)}, ${JSON.stringify(q)}, 1,
      ${JSON.stringify(more)})); true`;

  async function bigScreen() {
    await openAt(browser, 1280, 720, 'spectate.html');
    await run(`${gameState}; showing = true; show('joinScreen', false); show('siteFoot', false);
      show('barGame', true); show('displayScreen', true); true`);
  }
  const slide = () =>
    run(`(() => {
      const fits = stage.scrollHeight <= stage.clientHeight;
      const size = stage.style.getPropertyValue('--fit');
      render(prev);
      return { fits, size, own: stage.style.getPropertyValue('--fit') };
    })()`);

  for (const name of Object.keys(FILES)) {
    test(`${name}: an installed copy doesn’t count as ours`, async () => {
      await bigScreen();
      await run(reveal(question('zen-expert', 'q017')));
      held = [];
      await run(`gameLook.change('${name}'); true`);
      await until(() => held.length === 2, 'both weights are on their way');
      await frame();
      assert.strictEqual(await look(), 'primer', 'it waits for the font');
      await release();
      await until(async () => (await look()) === name, 'the new look');
      await arrived(name);
      const { fits, size, own } = await slide();
      assert.ok(fits, 'cut off');
      assert.strictEqual(size, own, 'measured again');
    });

    test(`${name}: a font after more than 3 seconds, on the big screen`, async () => {
      await bigScreen();
      await run(reveal(question('zen-expert', 'q017')));
      held = [];
      await run(`gameLook.change('${name}'); true`);
      await until(async () => (await look()) === name, 'the stand-in');
      await until(() => held.length === 2, 'both weights are on their way');
      await release();
      await arrived(name);
      const { fits, size, own } = await slide();
      assert.ok(fits, 'cut off');
      assert.strictEqual(size, own, 'measured again');
    });
  }

  for (const [set, id, kind] of [
    ['observability', 'q012', 'one right'],
    ['observability', 'q012', 'both wrong'],
    ['zen-nightmare', 'q001', 'one right'],
    ['zen-nightmare', 'q001', 'both wrong']
  ])
    for (const name of Object.keys(FILES))
      test(`${name}: at the reveal on a phone, ${set} ${id}, ${kind}`, async () => {
        await openAt(browser, 375, 667);
        const [s, q] = question(set, id);
        const teamVotes = { A: (q.correct + 1) % 4, B: (q.correct + 2) % 4 };
        const results = { A: false, B: false };
        const lastReveal = { correct: q.correct, results };
        const more = kind === 'one right' ? {} : { teamVotes, ownVote: teamVotes.A, lastReveal };
        await run(`${gameState}; joined = true; myPublicId = 'me'; showGame(true);
          ${reveal([s, q], more)}`);
        held = null;
        await run(`new Promise((r) => gameLook.change('${name}', () => r(true)))`);
        await arrived(name);
        const place = () =>
          run(`(() => {
            const box = document.querySelector('.answer.correct').getBoundingClientRect();
            return {
              at: scrollY,
              answer: box.top >= 0 && box.bottom <= innerHeight,
              why: $('why').getBoundingClientRect().bottom <= innerHeight
            };
          })()`);
        const got = await place();
        await run('scrollTo(0, 0); refit(true); true');
        assert.deepStrictEqual(got, await place(), 'as if it had come in this look');
        assert.ok(got.answer && got.why, JSON.stringify(got));
      });

  test('who has scrolled at the reveal stays there', async () => {
    await openAt(browser, 375, 667);
    await run(`${gameState}; joined = true; myPublicId = 'me'; showGame(true);
      ${reveal(question('observability', 'q012'))}`);
    await run(`scrollTo(0, 40); new Promise((r) => gameLook.change('plain', () => r(true)))`);
    await arrived('plain');
    assert.strictEqual(await run('scrollY'), 40);
  });
});
