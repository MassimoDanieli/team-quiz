'use strict';
// Game states with first picks on, for the browser tests. Runs in the page, on top
// of gameState() from questions.js, with the longest names and the longest lines.
/* global gameState */

function pickState(step, set, q, number, more = {}) {
  const phase = step === 'think' || step === 'discuss' ? 'question' : step;
  const seconds = more.seconds ?? 45;
  const size = more.size ?? 5;
  const players = [];
  for (const team of ['A', 'B'])
    for (let i = 0; i < size; i++)
      players.push({ id: i || team === 'B' ? team + i : 'me', name: team + i, team });
  const own = more.locked ? 3 : null;
  const first = { right: 3, of: 4, missing: true };
  return gameState(phase, set, q, number, {
    teams: { A: { name: 'W'.repeat(24), score: 10 }, B: { name: 'M'.repeat(24), score: 10 } },
    players,
    pickFirst: true,
    pickSeconds: 45,
    ...(phase === 'question'
      ? {
          step,
          deadline: Date.now() + seconds * 1000,
          votes: { A: !!more.locked, B: false },
          ownVote: own
        }
      : {}),
    ...(step === 'think'
      ? { progress: { A: { picked: size - 1, of: size }, B: { picked: size, of: size } } }
      : {}),
    ...(step === 'discuss' ? { counts: more.counts ?? { total: 40, by: [10, 10, 10, 10] } } : {}),
    ...(phase === 'reveal' || phase === 'gameover'
      ? { first: { A: first, B: { fewer: true, of: 4, missing: true } } }
      : {}),
    ...more.state
  });
}

module.exports = { pickState };
