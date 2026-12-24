'use strict';
// Big screen: a read-only view of one game for a projector or a screen share.
// It never receives a team's answer before the reveal, only who has locked.
const socket = io();
const KEYS = ['A', 'B', 'C', 'D'];

let showing = false;
let joining = false; // asked for a game and not answered yet
let myCode = '';
let prev = null; // last rendered state, to work out what changed
let page = 0; // after the match: 0 = final result, n = nth question played

const $ = (id) => document.getElementById(id);
const show = (id, on) => ($(id).hidden = !on);
function setText(id, text) {
  if ($(id).textContent !== text) $(id).textContent = text;
}
function announce(text) {
  $('live').textContent = text;
}

// A projector page may never be clicked, so sound starts off; the button both
// enables it and unlocks audio (it is a user gesture).
quizSound.enabled = false;
quizSound.arm();
$('soundToggle').onclick = () => {
  quizSound.enabled = !quizSound.enabled;
  quizSound.drawButton();
};

// ---- Joining ---- ?room=1234 (the host's "Big screen" link) shows it at once.
const roomParam = new URLSearchParams(location.search).get('room');
const urlCode = /^\d{4}$/.test(roomParam || '') ? roomParam : '';
$('codeInput').value ||= urlCode; // keep what was typed while this was loading

fetch('/config')
  .then((r) => r.json())
  .then((c) => {
    if (c.requiresPassword) show('pwWrap', true);
    else if (urlCode) doJoin();
  })
  .catch(() => {});

function joinError(msg) {
  setText('joinError', msg);
  $('codeInput').setAttribute('aria-invalid', String(/code/i.test(msg)));
  $('pwInput').setAttribute('aria-invalid', String(/password/i.test(msg)));
}

function setJoining(on) {
  joining = on;
  showConnecting('joinBtn', on);
}

function doJoin() {
  if (joining) return;
  const code = $('codeInput').value.trim();
  if (!/^\d{4}$/.test(code)) {
    joinError('Enter the 4-digit game code.');
    $('codeInput').focus();
    return;
  }
  joinError('');
  myCode = code;
  setJoining(true);
  announce('Connecting…');
  // Without a connection yet, the 'connect' handler sends it.
  if (socket.connected) sendJoin();
}
$('joinForm').onsubmit = (e) => {
  e.preventDefault();
  doJoin();
};

function sendJoin() {
  socket.emit('spectator:join', { code: myCode, password: $('pwInput').value });
}

function showDisplay(on) {
  setJoining(false);
  showing = on;
  show('displayScreen', on);
  show('barGame', on);
  show('siteFoot', !on);
  show('joinScreen', !on);
  show('conn', false);
  if (!on) {
    entering = false;
    gameLook.reset();
    prev = null;
    updateCountdown(null);
  }
}

socket.on('connect', () => {
  if (joining) joinError(''); // it may say that the game can't be reached
  // Rejoin silently after a reconnect (server restart, network blip).
  if ((showing || joining) && myCode) sendJoin();
});

socket.on('connect_error', () => {
  if (joining) setText('joinError', 'Can’t reach the game yet. Still trying…');
});

socket.on('disconnect', () => {
  entering = false; // the join is sent again
  if (!showing) return;
  show('conn', true);
  announce('Connection lost. Reconnecting.');
  fit();
});

socket.on('spectateError', ({ reason }) => {
  showDisplay(false);
  joinError(reason || 'Could not join.');
});

// Waits for the lettering of the game's look, so that it is never seen in another one.
let entering = false;
let heldState = null;
socket.on('spectating', ({ code, look: name }) => {
  if (showing) return enterGame(code);
  entering = true;
  heldState = null;
  gameLook.change(name, () => {
    if (!entering) return;
    entering = false;
    enterGame(code);
    if (heldState) showState(heldState);
    heldState = null;
  });
});

function enterGame(code) {
  if (!$('conn').hidden) announce('Connected again.');
  showDisplay(true);
  setText('roomCode', code);
  setText('lobbyCode', code);
}

socket.on('roomClosed', () => {
  showDisplay(false);
  joinError('');
  setText('joinError', 'The host closed this game.');
});

socket.on('state', (s) => {
  if (entering) {
    heldState = s;
    return;
  }
  if (showing) showState(s);
});
function showState(s) {
  render(s);
  gameLook.change(s.look);
  gameLook.prepare(s.nextLook);
  gameLook.remember(myCode, s.look, s.requiresPassword);
}
gameLook.onChange = () => prev && render(prev);

// ---- Rendering ----
function render(s) {
  const over = s.phase === 'gameover';
  if (over && (!prev || prev.phase !== 'gameover')) page = 0;
  playSounds(s);
  announceChanges(s);
  prev = s;

  const revealed = (s.phase === 'reveal' || over) && !!s.lastReveal;
  const past = over && page > 0 ? s.history[page - 1] : null;
  // One shape for the live question and for a question of the recap.
  let q = null;
  if (past) {
    q = { ...past, revealed: true };
  } else if (!over && s.current && (s.phase === 'question' || revealed)) {
    q = {
      ...s.current,
      number: s.questionNumber,
      revealed,
      votes: s.teamVotes || {},
      results: revealed ? s.lastReveal.results : null
    };
  }

  show('lobbyPanel', s.phase === 'login');
  show('drawPanel', s.phase === 'ready');
  show('qpanel', !!q);
  show('finalPanel', over && !past);
  show('made', over && !past);
  const wide = s.phase === 'ready' || (over && !past);
  show('teams', !wide);
  $('displayScreen').toggleAttribute('data-wide', wide);
  setText('phaseLabel', phaseText(s, q, past));

  if (s.phase === 'login') renderLobby(s);
  if (s.phase === 'ready') renderDraw(s);
  if (q) renderQuestion(s, q);
  if (over && !past) renderFinal(s);
  renderSteps(s, over);
  teamsUi.renderTeams(s, q);
  setText('target', teamsUi.winRule(s));
  show('target', !over);
  show('barJoin', !over); // the match can no longer be joined
  updateCountdown(s.phase === 'question' ? s.deadline : null);
  fit();
}

function phaseText(s, q, past) {
  if (past) return 'Recap, question ' + page + ' of ' + s.history.length;
  if (s.phase === 'login') return 'Lobby';
  if (s.phase === 'ready') return 'Starting soon';
  if (s.phase === 'gameover') return 'Match over';
  if (!q) return '';
  const step = { think: ', first picks', discuss: ', discussion' }[s.step] || '';
  return 'Question ' + s.questionNumber + (q.revealed ? ', answer' : step);
}

function nameItems(id, players) {
  $(id).replaceChildren(
    ...players.map((p) => {
      const li = document.createElement('li');
      li.textContent = p.name;
      return li;
    })
  );
}

function renderLobby(s) {
  const n = s.players.length;
  setText('lobbyTitle', n ? 'Waiting for the host to draw teams…' : 'Waiting for players…');
  const set = (s.stacks || []).find((st) => st.id === s.stackId);
  setText('lobbySet', set ? 'Question set: ' + set.name : '');
  show('lobbyLabel', n > 0);
  setText('lobbyLabel', 'Players (' + n + ')');
  nameItems('lobbyList', s.players);
}

function renderDraw(s) {
  ['A', 'B'].forEach((t) => {
    const members = s.players.filter((p) => p.team === t);
    setText('drawName' + t, s.teams[t].name + ' (' + members.length + ')');
    nameItems('drawList' + t, members);
  });
  const rest = s.players.filter((p) => !p.team).length;
  show('drawRest', rest > 0);
  setText('drawRest', 'Watching until the next draw: ' + rest);
}

function renderQuestion(s, q) {
  setText('qmeta', [q.topic, q.difficulty, q.setName].filter(Boolean).join(' · '));
  setText('qtext', q.text);
  $('qtext').toggleAttribute('data-long', q.text.length > 80);
  $('qtext').toggleAttribute('data-done', q.revealed);

  const list = $('qoptions');
  list.classList.toggle('revealed', q.revealed);
  list.toggleAttribute(
    'data-short',
    q.options.every((o) => o.length <= 40)
  );
  list.replaceChildren(...q.options.map((opt, i) => teamsUi.answer(s, q, opt, i)));

  show('why', q.revealed && !!q.explanation);
  setText('why', q.explanation || '');
  teamsUi.firstLines(s.phase === 'reveal' ? s : null, $('firstLines')); // never in the recap
  teamsUi.wrapCode($('qpanel'));
}

// ---- Final result and recap ----
function resultText(s) {
  return s.winner ? 'Winner: ' + s.teams[s.winner].name : 'It’s a tie';
}

function renderFinal(s) {
  teamsUi.renderWinner(s, $('winner'), 'h1');
  const last = s.history[s.history.length - 1];
  show('lastQ', !!last);
  if (!last) return;
  setText('lastText', last.text);
  setText('lastAnswer', 'Answer: ' + KEYS[last.correct] + ', ' + last.options[last.correct]);
  setText('lastWhy', last.explanation || '');
  teamsUi.firstLines(s, $('lastFirst'));
  teamsUi.wrapCode($('lastQ'));
}

function renderSteps(s, over) {
  const n = over ? s.history.length : 0;
  show('steps', n > 0);
  if (!n) return;
  show('prevBtn', page > 0);
  show('nextBtn', page < n);
  setText('prevBtn', page === 1 ? 'Back to the result' : 'Previous question');
  setText('nextBtn', page === 0 ? 'Look back at the questions' : 'Next question');
}

function step(by) {
  if (!prev || prev.phase !== 'gameover') return;
  const to = page + by;
  if (to < 0 || to > prev.history.length) return;
  page = to;
  const hadFocus = $('steps').contains(document.activeElement);
  render(prev);
  const used = $(by > 0 ? 'nextBtn' : 'prevBtn');
  if (hadFocus) (used.hidden ? $(by > 0 ? 'prevBtn' : 'nextBtn') : used).focus();
  announce(page ? 'Question ' + page + '. ' + $('qtext').textContent : resultText(prev));
}
$('prevBtn').onclick = () => step(-1);
$('nextBtn').onclick = () => step(1);
document.addEventListener('keydown', (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === 'ArrowRight' || e.key === 'PageDown') step(1);
  if (e.key === 'ArrowLeft' || e.key === 'PageUp') step(-1);
});

// ---- Fit ---- nobody can scroll a projector: use the largest text that fits.
// Below 50% the text would be unreadable, so long name lists are cut instead.
const slide = matchMedia('(min-width: 60rem) and (min-height: 30rem)');
function fit() {
  const stage = $('stage');
  if (!showing || !slide.matches) return;
  const spills = () =>
    stage.scrollHeight > stage.clientHeight || stage.scrollWidth > stage.clientWidth;
  for (let pct = 125; pct >= 50; pct -= 5) {
    stage.style.setProperty('--fit', String(pct / 100));
    if (!spills()) return;
  }
  const lists = [...stage.querySelectorAll('.names')]
    .filter((el) => el.getClientRects().length)
    .map((el) => ({ el, total: el.children.length, more: document.createElement('li') }));
  while (lists.length && spills()) {
    const { el, total, more } = lists.sort(
      (a, b) => b.el.children.length - a.el.children.length
    )[0];
    if (el.children.length < 3) return;
    more.remove();
    el.lastElementChild.remove();
    more.textContent = 'and ' + (total - el.children.length) + ' more';
    el.append(more);
  }
}
addEventListener('resize', () => prev && render(prev));
document.fonts.ready.then(fit);

// ---- Sound and announcements ----
function playSounds(s) {
  if (!prev || s.phase === prev.phase) return;
  if (s.phase === 'reveal' && s.lastReveal) quizSound.reveal(null);
  else if (s.phase === 'gameover') quizSound.fanfare();
}

function announceChanges(s) {
  if (s === prev) return;
  const changed = !prev || prev.phase !== s.phase;
  if (s.phase === 'question' && (changed || prev.questionNumber !== s.questionNumber)) {
    announce('Question ' + s.questionNumber + '. ' + s.current.text);
  } else if (s.phase === 'question' && prev.step !== s.step) {
    announce('Now the teams talk it over.');
  } else if (s.phase === 'question') {
    const locked = ['A', 'B'].filter((t) => s.votes[t] && !prev.votes[t]);
    if (locked.length)
      announce('Locked in: ' + locked.map((t) => s.teams[t].name).join(', ') + '.');
  } else if (changed && s.phase === 'ready') {
    announce('Teams are set.');
  } else if (changed && (s.phase === 'reveal' || s.phase === 'gameover')) {
    const over = s.phase === 'gameover';
    // A match ended early by the host has no new answer to read out.
    const answered = s.lastReveal && !(over && s.endedByHost);
    const c = answered ? s.lastReveal.correct : 0;
    announce(
      [
        over ? resultText(s) + '.' : '',
        answered ? 'Correct answer: ' + KEYS[c] + ', ' + s.current.options[c] + '.' : '',
        answered ? s.current.explanation || '' : '',
        ...teamsUi.firstLines(s, document.createElement('div')),
        ['A', 'B'].map((t) => s.teams[t].name + ' ' + s.teams[t].score).join(', ') + '.'
      ]
        .filter(Boolean)
        .join(' ')
    );
  }
}

// ---- Clock ----
let cdTimer = null;
let cdDeadline = null;
function updateCountdown(deadline) {
  cdDeadline = deadline;
  show('timeLabel', !!deadline);
  clearInterval(cdTimer);
  if (!deadline) return;
  tick();
  cdTimer = setInterval(tick, 250);
}
function tick() {
  const left = Math.max(0, Math.ceil((cdDeadline - Date.now()) / 1000));
  setText('countdown', Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0'));
  $('timeLabel').classList.toggle('soon', left <= 10);
}

// ---- Ready ---- Show may have been pressed while this script was loading.
window.earlyJoin.appReady = true;
if (window.earlyJoin.tapped) {
  showConnecting('joinBtn', false);
  doJoin();
}
