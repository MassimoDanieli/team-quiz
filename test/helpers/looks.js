'use strict';
// Runs existing browser tests again in another look: from here on, every page they open
// has it. Call it before requiring the test file.

const assert = require('node:assert');
const questions = require('./questions');

// Runs in the page.
/* global document, getComputedStyle, gameLook */
async function wear(look) {
  const primer = document.documentElement.dataset.look === undefined;
  const drawn = new Promise((resolve) => gameLook.change(look, resolve));
  await drawn;
  const font = getComputedStyle(document.body).fontFamily.split(',')[0].replace(/"/g, '');
  await Promise.all([400, 700].map((weight) => document.fonts.load(`${weight} 1em '${font}'`)));
  const loaded = [...document.fonts].filter(
    (f) => f.family.replace(/"/g, '') === font && f.status === 'loaded'
  ).length;
  return { primer, look: document.documentElement.dataset.look || 'primer', font, loaded };
}

const FONTS = { primer: 'Quiz Andika', 'road-sign': 'Quiz Overpass', plain: 'Quiz Inter' };
async function putOn({ run }, look) {
  const got = await run(`(${wear})('${look}')`);
  assert.deepStrictEqual(got, { primer: true, look, font: FONTS[look], loaded: 2 });
}

// The slowest file is in two parts, each with every second question: [0, 2] and [1, 2].
function inLook(look, [part, parts] = [0, 1]) {
  const { openAt, sets } = questions;
  questions.sets = sets.map((set) => ({
    ...set,
    questions: set.questions.filter((q, i) => i % parts === part)
  }));
  questions.total = questions.sets.reduce((sum, set) => sum + set.questions.length, 0);
  questions.openAt = async (browser, ...where) => {
    await openAt(browser, ...where);
    await putOn(browser, look);
  };
}

module.exports = { inLook, putOn, FONTS };
