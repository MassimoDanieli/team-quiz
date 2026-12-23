'use strict';
// Every question of every set, drawn on the real player page without a server game.

const fs = require('node:fs');
const path = require('node:path');
const { ROOT, until } = require('./chrome');

const dir = path.join(ROOT, 'questions');
const sets = fs
  .readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')))
  .map(({ id, questions }) => ({ id, questions }));
const total = sets.reduce((n, s) => n + s.questions.length, 0);

// Runs in the page, with render() from app.js.
/* global render */
function drawQuestion(set, q, number, seconds, locked) {
  render({
    phase: 'question',
    teams: { A: { name: 'W'.repeat(24), score: 10 }, B: { name: 'M'.repeat(24), score: 10 } },
    players: [
      { id: 'me', name: 'Giulia', team: 'A' },
      { id: 'x', name: 'Tom', team: 'B' }
    ],
    votes: { A: locked, B: false },
    ownVote: locked ? 3 : null,
    winner: null,
    questionNumber: number,
    winScore: 10,
    stackId: set.id,
    stacks: [],
    deadline: Date.now() + seconds * 1000,
    timerSeconds: 60,
    current: { topic: q.topic, difficulty: q.difficulty, text: q.text, options: q.options }
  });
}

// Opens the player page at a size, with nothing drawn yet.
async function openAt({ send, run, url }, width, height) {
  await send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false
  });
  await run('window.leaving = true');
  await send('Page.navigate', { url });
  await until(() => run(`!window.leaving && document.readyState === 'complete'`), 'the page');
  await run('document.fonts.ready.then(() => true)');
}

module.exports = { sets, total, drawQuestion, openAt };
