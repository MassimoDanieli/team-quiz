'use strict';

const crypto = require('crypto');
const { shuffle } = require('./util');
const { pickTwoNames } = require('./teamNames');
const { cleanName, validAnswer, LOOKS } = require('./validation');

// Bounds for the host-configurable target score. Below 1 is meaningless; above
// 20 the match no longer fits a single session.
const WIN_SCORE_MIN = 1;
const WIN_SCORE_MAX = 20;

// First picks, an option: everyone picks alone before the team talks.
const PICK_SECONDS_MIN = 20; // the last 10 have a countdown
const PICK_SECONDS_MAX = 120;
const DROP_GRACE_MS = 5000; // a refresh must not end the step for everyone
const LINE_FOR_OTHERS = 4; // fewer picks than this would show who was right

// Number.isInteger never coerces, so null, true, '8' and [4] all take the default.
function clampWinScore(n) {
  if (!Number.isInteger(n)) return 3;
  return Math.min(WIN_SCORE_MAX, Math.max(WIN_SCORE_MIN, n));
}

// Encapsulates the whole game state machine.
// phases: 'login' | 'ready' | 'question' | 'reveal' | 'gameover'
// With first picks on, a question has two steps: 'think', then 'discuss'.
// Pure of any transport concerns — the socket layer calls these methods and broadcasts.
// Nobody to pick apart from, going by a team's progress.
const isAlone = ({ of, notAlone }) => of < 2 && !notAlone;

class GameEngine {
  constructor({ sets, order, store, winScore, requiresPassword, maxPlayers, timerSeconds }) {
    this.sets = sets;
    this.order = order;
    this.store = store;
    this.winScore = clampWinScore(winScore);
    this.requiresPassword = !!requiresPassword;
    this.maxPlayers = maxPlayers || 200;
    this.timerSeconds = Number.isInteger(timerSeconds) ? timerSeconds : 60;
    this.pickFirst = false;
    this.pickSeconds = 45;
    this.look = LOOKS[0]; // like the settings above, it stays for the next match
    this.nextLook = null; // chosen while an answer is shown
    this.defaultStack = order[0];
    this.tierCounts = {};
    for (const id of order) {
      const c = { medium: 0, hard: 0, pro: 0 };
      for (const q of sets[id].questions) c[q.difficulty || 'hard']++;
      this.tierCounts[id] = c;
    }
    this.asked = new Set(); // keys of the questions asked in this match
    this.lastAsked = null; // key of the latest question; outlives the match
    this.game = this._fresh({});
  }

  _fresh(players) {
    const [n1, n2] = pickTwoNames();
    return {
      phase: 'login',
      stackId: this.defaultStack,
      teams: {
        A: { id: 'A', name: n1, score: 0 },
        B: { id: 'B', name: n2, score: 0 }
      },
      // playerId -> { id, name, team, connected }. Without a prototype, so that an id
      // such as "constructor" is a player like any other.
      players: Object.assign(Object.create(null), players),
      current: null,
      votes: { A: null, B: null },
      lastReveal: null,
      winner: null,
      questionNumber: 0,
      history: [],
      deadline: null,
      step: null, // 'think' | 'discuss' with first picks on, during a question
      picks: new Map(), // playerId -> answer, only during 'think'
      first: null, // the totals of each team, frozen when 'think' ends
      currentSetId: null,
      endedByHost: false,
      difficulty: ['medium', 'hard', 'pro']
    };
  }

  get phase() {
    return this.game.phase;
  }

  playerCount() {
    return Object.keys(this.game.players).length;
  }

  connectedPlayers() {
    return Object.values(this.game.players).filter((p) => p.connected);
  }

  // ---- Players ----
  // `playerId` is the reclaim secret (client-generated, sent only on join —
  // never broadcast). `publicId` is a separate, server-generated identifier
  // that's safe to show to every client in the room: knowing it grants no
  // ability to take over that player's session, unlike `playerId`.
  join(playerId, name) {
    const g = this.game;
    const clean = cleanName(name);
    if (!g.players[playerId] && Object.keys(g.players).length >= this.maxPlayers) {
      return { ok: false, error: 'Session is full' };
    }
    const existing = g.players[playerId];
    if (existing) {
      existing.connected = true;
      // Another name in the same tab: perhaps the next person at that computer.
      if (existing.name !== clean) g.picks.delete(playerId);
      existing.name = clean;
    } else {
      // Late joiners (after a draw) start unassigned; they get a team on next draw.
      g.players[playerId] = {
        id: playerId,
        publicId: crypto.randomBytes(9).toString('base64url'),
        name: clean,
        team: null,
        connected: true
      };
    }
    return { ok: true, name: clean, publicId: g.players[playerId].publicId };
  }

  setConnected(playerId, connected, now = Date.now()) {
    const p = this.game.players[playerId];
    if (!p) return false;
    p.connected = connected;
    p.droppedAt = connected ? null : now;
    return true;
  }

  // The player gave the place up: the id no longer brings the team back.
  // A vote their team already locked stands.
  leave(playerId) {
    this.game.picks.delete(playerId);
    return !!this.game.players[playerId] && delete this.game.players[playerId];
  }

  // ---- Host controls ----
  drawTeams() {
    const g = this.game;
    if (g.phase !== 'login' && g.phase !== 'ready') return { ok: false };
    const ids = shuffle(this.connectedPlayers().map((p) => p.id));
    if (ids.length < 2) return { ok: false, error: 'Need at least 2 players to draw teams' };
    const half = Math.ceil(ids.length / 2);
    ids.forEach((id, i) => {
      g.players[id].team = i < half ? 'A' : 'B';
    });
    g.phase = 'ready';
    return { ok: true };
  }

  start() {
    const g = this.game;
    if (g.phase !== 'ready' && g.phase !== 'gameover') return { ok: false };
    const hasA = this.connectedPlayers().some((p) => p.team === 'A');
    const hasB = this.connectedPlayers().some((p) => p.team === 'B');
    if (!hasA || !hasB) return { ok: false, error: 'Draw teams first' };
    g.teams.A.score = 0;
    g.teams.B.score = 0;
    g.winner = null;
    g.questionNumber = 0;
    g.history = [];
    g.endedByHost = false;
    this.asked.clear();
    this._nextQuestion();
    return { ok: true };
  }

  next() {
    if (this.game.phase === 'gameover') return { ok: false };
    this._nextQuestion();
    return { ok: true };
  }

  // Picks from the chosen set and tiers: never asked before if possible, else
  // not in this match, and never the question that was just on screen.
  _draw(set) {
    const key = (q) => set.id + '/' + q.id;
    // If the set has no questions in the chosen tiers, fall back to all.
    let pool = set.questions.filter((q) => this.game.difficulty.includes(q.difficulty || 'hard'));
    if (pool.length === 0) pool = set.questions;

    // This match has had them all: a second round is the only way on.
    if (pool.every((q) => this.asked.has(key(q)))) pool.forEach((q) => this.asked.delete(key(q)));

    const used = this.store.getUsed(set.id);
    let unused = pool.filter((q) => !used.includes(q.id));
    if (unused.length === 0) {
      // Only these tiers ran out; the others keep their history.
      this.store.resetUsed(
        set.id,
        pool.map((q) => q.id)
      );
      unused = pool;
    }

    const notLast = (q) => key(q) !== this.lastAsked;
    const fresh = (q) => notLast(q) && !this.asked.has(key(q));
    // `unused` can hold only questions from this match, after a history reset.
    const from = [unused.filter(fresh), pool.filter(fresh), pool.filter(notLast), pool].find(
      (list) => list.length > 0
    );
    const q = from[Math.floor(Math.random() * from.length)];
    this.asked.add(key(q));
    this.lastAsked = key(q);
    this.store.markUsed(set.id, q.id);
    return q;
  }

  _nextQuestion() {
    const g = this.game;
    const set = this.sets[g.stackId] || this.sets[this.defaultStack];
    this._takeNextLook();
    g.current = this._draw(set);
    g.currentSetId = set.id;
    g.votes = { A: null, B: null };
    g.lastReveal = null;
    g.phase = 'question';
    g.questionNumber++;
    this._clearPicks();
    if (!this.pickFirst) {
      this._startTimer();
      return;
    }
    g.step = 'think';
    g.deadline = Date.now() + this.pickSeconds * 1000;
    this.shownProgress = JSON.stringify(this._progress());
    if (this._allPicked()) this.startDiscussion(); // one person in each team
  }

  _startTimer(now = Date.now()) {
    this.game.deadline = this.timerSeconds > 0 ? now + this.timerSeconds * 1000 : null;
  }

  // ---- First picks ----
  // Who picked what exists only in `picks`, and only until the step ends. After
  // that there are totals, which no longer change: a total that dropped when
  // somebody left would show what they had picked.
  _clearPicks() {
    const g = this.game;
    g.step = null;
    g.picks = new Map();
    g.first = null;
  }

  // The members to wait for: connected, or gone for a moment only.
  _present(team, now = Date.now()) {
    return Object.values(this.game.players).filter(
      (p) => p.team === team && (p.connected || (p.droppedAt && now - p.droppedAt < DROP_GRACE_MS))
    );
  }

  _progress(now = Date.now()) {
    const count = (team) => {
      const present = this._present(team, now);
      const { picks, players } = this.game;
      const saved = [...picks.keys()].filter((id) => players[id].team === team).length;
      return {
        picked: present.filter((p) => picks.has(p.id)).length,
        of: present.length,
        // One left, but a teammate who dropped out had saved a pick: there are totals.
        ...(present.length === 1 && saved > 1 ? { notAlone: true } : {})
      };
    };
    return { A: count('A'), B: count('B') };
  }

  // Someone alone in a team has nobody to pick apart from, so nobody waits for them.
  _allPicked(now = Date.now()) {
    const teams = Object.values(this._progress(now));
    return teams.some((t) => t.of > 0) && teams.every((t) => isAlone(t) || t.picked === t.of);
  }

  // Returns false if refused, 'saved', or 'done' when it was the last one.
  pick(playerId, answer, question, now = Date.now()) {
    const g = this.game;
    if (g.step !== 'think' || question !== g.questionNumber || now >= g.deadline) return false;
    const p = playerId && g.players[playerId];
    if (!p || !p.team || !validAnswer(answer)) return false;
    if (isAlone(this._progress(now)[p.team])) return false;
    g.picks.set(playerId, answer);
    if (!this._allPicked(now)) return 'saved';
    this.startDiscussion(now);
    return 'done';
  }

  // Only ever for that player's own connection.
  pickOf(playerId) {
    return this.game.picks.get(playerId) ?? null;
  }

  // Everyone has picked, the time is up, or the host skips ahead.
  startDiscussion(now = Date.now()) {
    const g = this.game;
    if (g.step !== 'think') return false;
    const progress = this._progress(now);
    g.first = {};
    for (const team of ['A', 'B']) {
      const by = [0, 0, 0, 0];
      for (const [id, answer] of g.picks) {
        if (g.players[id].team === team) by[answer]++;
      }
      const total = by.reduce((a, b) => a + b, 0);
      const { picked, of } = progress[team];
      g.first[team] = { by, total, missing: picked < of, alone: of === 1 && total < 2 };
    }
    g.picks = new Map();
    g.step = 'discuss';
    this._startTimer(now);
    return true;
  }

  // What a team may see of its own first picks while it talks.
  _ownCounts(team) {
    const { by, total, alone } = this.game.first[team];
    if (alone) return { alone };
    return total < 2 ? { total } : { total, by: by.slice() }; // one pick has a face
  }

  // How many were right first. Other teams, the host and the big screen get it only
  // when it can't show what one person picked.
  _firstRight(team, viewer) {
    const { first, current } = this.game;
    if (!first || first[team].total < 2) return null;
    const { by, total: of, missing } = first[team];
    const right = by[current.correct];
    if (viewer === team) return { right, of, missing };
    if (of < LINE_FOR_OTHERS) return null;
    return right < 2 ? { fewer: true, of, missing } : { right, of, missing };
  }

  // Like the target score, fixed once the match is under way.
  setPickFirst(on) {
    const { phase } = this.game;
    if (typeof on !== 'boolean' || (phase !== 'login' && phase !== 'ready')) return false;
    this.pickFirst = on;
    return true;
  }

  // Applies from the next question.
  setPickSeconds(n) {
    if (!Number.isInteger(n) || n < PICK_SECONDS_MIN || n > PICK_SECONDS_MAX) return false;
    this.pickSeconds = n;
    return true;
  }

  // How the players' pages and the big screen look. Never while a question is open, and
  // while its answer is shown only from the next one: nothing moves while people read.
  setLook(look) {
    const { phase } = this.game;
    if (!LOOKS.includes(look) || phase === 'question') return false;
    this.nextLook = look;
    if (phase !== 'reveal' || look === this.look) this._takeNextLook();
    return true;
  }

  _takeNextLook() {
    this.look = this.nextLook || this.look;
    this.nextLook = null;
  }

  reveal() {
    const g = this.game;
    if (!g.current) return;
    if (g.step === 'think') this._clearPicks(); // nobody has seen them, and nobody will
    g.step = null;
    const correct = g.current.correct;
    const results = { A: g.votes.A === correct, B: g.votes.B === correct };
    if (results.A) g.teams.A.score++;
    if (results.B) g.teams.B.score++;
    g.lastReveal = { correct, results };
    g.phase = 'reveal';
    g.deadline = null;
    const setName = (this.sets[g.currentSetId] || this.sets[this.defaultStack]).name;
    g.history.push({
      number: g.questionNumber,
      setName,
      topic: g.current.topic,
      text: g.current.text,
      difficulty: g.current.difficulty || 'hard',
      options: g.current.options,
      correct,
      explanation: g.current.explanation || '',
      votes: { A: g.votes.A, B: g.votes.B },
      results
    });

    const a = g.teams.A.score;
    const b = g.teams.B.score;
    if ((a >= this.winScore || b >= this.winScore) && a !== b) {
      g.phase = 'gameover';
      g.winner = a > b ? 'A' : 'B';
    }
  }

  hostReveal() {
    if (this.game.phase !== 'question') return false;
    this.reveal();
    return true;
  }

  // Host ends the match early. Leader wins; equal scores => declared tie (winner null).
  // A question in flight is discarded and does not score.
  endMatch() {
    const g = this.game;
    if (g.phase !== 'question' && g.phase !== 'reveal') return { ok: false };
    const a = g.teams.A.score;
    const b = g.teams.B.score;
    g.winner = a > b ? 'A' : b > a ? 'B' : null;
    g.endedByHost = true;
    this._takeNextLook();
    g.deadline = null;
    this._clearPicks();
    g.phase = 'gameover';
    return { ok: true };
  }

  // Per-question timer in seconds; 0 disables. Applies from the next question.
  setTimer(seconds) {
    if (!Number.isInteger(seconds) || seconds < 0 || seconds > 600) return false;
    this.timerSeconds = seconds;
    return true;
  }

  // Host-configurable target score, per room. Only settable before the match is
  // under way: lowering it mid-match would hand out a retroactive win, and
  // raising it while a team sits one point from the line is just as unfair.
  // Only a real number is accepted: no coercion of true, '5' or [4] off the socket.
  setWinScore(score) {
    if (!Number.isInteger(score) || score < WIN_SCORE_MIN || score > WIN_SCORE_MAX) return false;
    const phase = this.game.phase;
    if (phase !== 'login' && phase !== 'ready') return false;
    this.winScore = score;
    return true;
  }

  // Called periodically by the transport layer; reveals when time is up.
  // Teams that have not voted simply score nothing (reveal treats null as wrong).
  // Returns true when there is something new to show.
  checkTimeout(now = Date.now()) {
    const g = this.game;
    if (g.step === 'think') {
      if (now >= g.deadline || this._allPicked(now)) return this.startDiscussion(now);
      // New picks are shown from here, not one by one: a full room would
      // otherwise get the whole game again for each of its players.
      const progress = JSON.stringify(this._progress(now));
      const changed = progress !== this.shownProgress;
      this.shownProgress = progress;
      return changed;
    }
    if (g.phase !== 'question' || !g.deadline || now < g.deadline) return false;
    this.reveal();
    return true;
  }

  // `question` (optional) is the question number the client was answering, so a
  // vote delayed by the network cannot land on the following question.
  vote(playerId, answer, question) {
    const g = this.game;
    if (question !== undefined && question !== g.questionNumber) return false;
    const p = playerId && g.players[playerId];
    if (!p || !p.team) return false; // spectators / unassigned can't vote
    const team = p.team;
    if (g.phase !== 'question' || g.step === 'think') return false;
    if (g.votes[team] !== null) return false; // team vote locks once cast
    if (!validAnswer(answer)) return false;
    g.votes[team] = answer;
    if (g.votes.A !== null && g.votes.B !== null) this.reveal();
    return true;
  }

  // New match: keep connected players, clear teams + scores, back to login.
  // Does NOT touch the persistent used-question history.
  resetMatch() {
    const g = this.game;
    Object.values(g.players).forEach((p) => {
      p.team = null;
    });
    g.teams.A.score = 0;
    g.teams.B.score = 0;
    g.current = null;
    g.votes = { A: null, B: null };
    g.lastReveal = null;
    g.winner = null;
    g.questionNumber = 0;
    g.history = [];
    g.deadline = null;
    g.currentSetId = null;
    g.endedByHost = false;
    this._takeNextLook();
    this._clearPicks();
    g.phase = 'login';
  }

  resetHistory() {
    this.store.resetUsed(this.game.stackId);
  }

  // Allowed in any phase; mid-game it takes effect from the next question.
  setStack(id) {
    if (typeof id !== 'string' || !Object.hasOwn(this.sets, id)) return false;
    this.game.stackId = id;
    return true;
  }

  // tiers: non-empty array drawn from medium|hard|pro. Applies from the next question.
  setDifficulty(tiers) {
    const VALID = ['medium', 'hard', 'pro'];
    if (!Array.isArray(tiers)) return false;
    const norm = VALID.filter((t) => tiers.includes(t));
    if (norm.length === 0) return false;
    this.game.difficulty = norm;
    return true;
  }

  rerollNames() {
    if (this.game.phase === 'question') return false;
    const [n1, n2] = pickTwoNames();
    this.game.teams.A.name = n1;
    this.game.teams.B.name = n2;
    return true;
  }

  setName(team, name) {
    const g = this.game;
    if ((team === 'A' || team === 'B') && typeof name === 'string' && name.trim()) {
      g.teams[team].name = cleanName(name, g.teams[team].name);
      return true;
    }
    return false;
  }

  teamOf(playerId) {
    const p = playerId && this.game.players[playerId];
    return p ? p.team : null;
  }

  // ---- State view ----
  // `team` is the viewer's own team ('A' | 'B'), if any. It unlocks `ownVote`,
  // the answer that team locked; everyone else only learns that it voted.
  publicState(role, team = null) {
    const g = this.game;
    const players = this.connectedPlayers().map((p) => ({
      id: p.publicId,
      name: p.name,
      team: p.team
    }));
    const base = {
      phase: g.phase,
      teams: {
        A: { name: g.teams.A.name, score: g.teams.A.score },
        B: { name: g.teams.B.name, score: g.teams.B.score }
      },
      players,
      votes: { A: g.votes.A !== null, B: g.votes.B !== null },
      ownVote: team === 'A' || team === 'B' ? g.votes[team] : null,
      winner: g.winner,
      questionNumber: g.questionNumber,
      winScore: this.winScore,
      requiresPassword: this.requiresPassword,
      stackId: g.stackId,
      stacks: this.order.map((id) => ({
        id,
        name: this.sets[id].name,
        description: this.sets[id].description,
        total: this.sets[id].questions.length,
        used: this.store.getUsed(id).length,
        tiers: this.tierCounts[id]
      })),
      difficulty: g.difficulty.slice(),
      usedCount: this.store.getUsed(g.stackId).length,
      totalQuestions: (this.sets[g.stackId] || this.sets[this.defaultStack]).questions.length,
      deadline: g.deadline,
      timerSeconds: this.timerSeconds,
      pickFirst: this.pickFirst,
      pickSeconds: this.pickSeconds,
      look: this.look,
      nextLook: this.nextLook,
      currentSetId: g.currentSetId,
      endedByHost: g.endedByHost
    };
    // Only with first picks on. Totals go to their own team, never to the host:
    // that window may be shared with everyone.
    if (g.step) base.step = g.step;
    if (g.step === 'think') base.progress = this._progress();
    if (g.step === 'discuss' && (team === 'A' || team === 'B')) base.counts = this._ownCounts(team);
    if (g.phase === 'gameover') base.history = g.history;
    if (g.current) {
      base.current = {
        topic: g.current.topic,
        text: g.current.text,
        options: g.current.options,
        difficulty: g.current.difficulty || 'hard'
      };
      if (role === 'host' || g.phase === 'reveal' || g.phase === 'gameover') {
        base.current.correct = g.current.correct;
        base.current.explanation = g.current.explanation;
      }
    }
    if (g.phase === 'reveal' || g.phase === 'gameover') {
      base.lastReveal = g.lastReveal;
      base.teamVotes = { A: g.votes.A, B: g.votes.B };
      if (g.first) {
        base.first = { A: this._firstRight('A', team), B: this._firstRight('B', team) };
      }
    }
    return base;
  }
}

module.exports = { GameEngine, WIN_SCORE_MIN, WIN_SCORE_MAX };
