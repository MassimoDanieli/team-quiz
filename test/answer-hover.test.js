'use strict';
// A selected answer under the mouse, in every look. In Chrome. SKIPPED where it is missing.

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert');
const { skip, start, until } = require('./helpers/chrome');
const { sets, gameState, openAt } = require('./helpers/questions');
const { putOn } = require('./helpers/looks');

describe('a selected answer under the mouse', { skip }, () => {
  let browser;
  before(async () => {
    browser = await start();
  });
  after(() => browser && browser.stop());

  for (const [name, away, over] of [
    ['primer', 'rgb(255, 255, 255)', 'rgb(244, 250, 246)'],
    ['road-sign', 'rgb(255, 208, 46)', 'rgb(255, 208, 46)'],
    ['plain', 'rgb(232, 237, 255)', 'rgb(232, 237, 255)']
  ])
    test(name, async () => {
      const { run, send } = browser;
      await openAt(browser, 1280, 720);
      if (name !== 'primer') await putOn(browser, name);
      const { x, y } = await run(`${gameState}; joined = true; myPublicId = 'me'; showGame(true);
        render(gameState('question', { id: '${sets[0].id}' },
          ${JSON.stringify(sets[0].questions[0])}, 1));
        document.querySelector('.answer input').click();
        (({ x, y }) => ({ x: x + 60, y: y + 20 }))(
          document.querySelector('.answer').getBoundingClientRect())`);
      const move = (to) => send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...to });
      const hovered = `document.querySelector('.answer').matches(':hover')`;
      const colour = `getComputedStyle(document.querySelector('.answer')).backgroundColor`;
      await move({ x: 900, y: 5 });
      await until(() => run('!' + hovered), 'the mouse is away');
      assert.strictEqual(await run(colour), away);
      await move({ x, y });
      await until(() => run(hovered), 'the mouse is over it');
      assert.strictEqual(await run(colour), over);
    });
});
