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

// Runs in the page: a whole game state, for any phase and any of the live pages.
function gameState(phase, set, q, number, more = {}) {
  const shown = phase === 'reveal' || phase === 'gameover';
  const wrong = (q.correct + 1) % 4;
  const votes = { A: wrong, B: q.correct };
  const results = { A: false, B: true };
  return {
    phase,
    teams: {
      A: { name: 'The Sleepy Narwhals', score: 1 },
      B: { name: 'Quacking Legends', score: 3 }
    },
    players: [
      { id: 'me', name: 'Giulia', team: phase === 'login' ? null : 'A' },
      { id: 'x', name: 'Tom', team: phase === 'login' ? null : 'B' }
    ],
    votes: { A: shown, B: shown },
    ownVote: shown ? wrong : null,
    winner: phase === 'gameover' ? 'B' : null,
    questionNumber: number,
    winScore: 3,
    stackId: set.id,
    stacks: [
      {
        id: set.id,
        name: set.id,
        description: '',
        total: 9,
        used: 1,
        tiers: { medium: 3, hard: 3, pro: 3 }
      }
    ],
    difficulty: ['medium', 'hard', 'pro'],
    deadline: phase === 'question' ? Date.now() + 60000 : null,
    timerSeconds: 60,
    ...(phase === 'login' || phase === 'ready' ? {} : { current: { ...q } }),
    ...(shown ? { lastReveal: { correct: q.correct, results }, teamVotes: votes } : {}),
    ...(phase === 'gameover'
      ? { history: [{ ...q, number, setName: set.id, votes, results }] }
      : {}),
    ...more
  };
}

// Opens a page at a size, with nothing drawn yet.
async function openAt({ send, run, url }, width, height, page = '') {
  await send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false
  });
  await run('window.leaving = true');
  await send('Page.navigate', { url: url + '/' + page });
  await until(() => run(`!window.leaving && document.readyState === 'complete'`), 'the page');
  await run('document.fonts.ready.then(() => true)');
  // The server doesn't know the game states drawn here: a connection that opens
  // later would send the page back to the join form.
  await run(`typeof socket === 'undefined' || socket.disconnect(); true`);
}

module.exports = { sets, total, drawQuestion, gameState, openAt };
