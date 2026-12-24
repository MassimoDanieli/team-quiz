'use strict';
const socket = io();
const KEYS = ['A', 'B', 'C', 'D'];

// The id is the key to this player's place, so a reload or a dropped connection
// gets the same team back. It lives in this tab only (sessionStorage) and is
// deleted on leaving, so the next person on a shared computer cannot use it.
function uuid() {
  if (crypto && crypto.randomUUID) return crypto.randomUUID();
  return 'p-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}
let playerId = sessionStorage.getItem('quizPlayerId');
// While a page reloads, its old copy can still run for a moment. Only the newest copy
// in a tab may erase the place kept there.
const pageId = uuid();
const takeTab = () => sessionStorage.setItem('quizPage', pageId);
takeTab();
window.addEventListener('pageshow', (e) => e.persisted && takeTab());
// Older versions kept these for good.
localStorage.removeItem('quizPlayerId');
localStorage.removeItem('quizRoomCode');
let myName = localStorage.getItem('quizPlayerName') || '';
// The game this tab has a place in: kept only after a successful join, and
// stronger than the address, which may still hold another code (?room=1234).
let placeCode = sessionStorage.getItem('quizRoomCode') || '';
function urlCode() {
  const code = new URLSearchParams(location.search).get('room');
  return code && /^\d{4}$/.test(code) ? code : '';
}
function setUrlCode(code) {
  const url = new URL(location.href);
  if (code) url.searchParams.set('room', code);
  else url.searchParams.delete('room');
  history.replaceState(null, '', url);
}
let myCode = placeCode || urlCode(); // the game to join

let myPassword = ''; // kept in memory only, so a dropped connection can rejoin

let joined = false;
let joining = false; // Join was pressed and the server has not answered yet
let myPublicId = null;
let prev = null; // last rendered state, to work out what changed
history.scrollRestoration = 'manual'; // render() decides what to show first
let picked = null; // private selection, never sent before the lock
let lockSent = false;
// First picks. Saved on the server until the step ends, for this player only.
let savedPick = null;
let pickSent = false;
let pickLost = false; // the step ended before the last one was saved
let joinPick; // what the server still had after a refresh
let answersDrawn = '';

const $ = (id) => document.getElementById(id);
const show = (id, on) => {
  $(id).hidden = !on;
};
const setText = (id, text) => {
  const el = typeof id === 'string' ? $(id) : id;
  if (el.textContent !== text) el.textContent = text;
};

// ---- Announcements ----
// Messages raised in the same moment are read as one, in order.
let pending = [];
let announcing = null;
function announce(msg) {
  if (!msg) return;
  pending.push(msg);
  if (pending.length > 1) return;
  $('live').textContent = '';
  announcing = setTimeout(() => {
    $('live').textContent = pending.join(' ');
    pending = [];
  }, 100);
}

// ---- Sound ----
quizSound.arm();
$('soundToggle').onclick = () => {
  quizSound.enabled = !quizSound.enabled;
  quizSound.drawButton();
};

// ---- Joining ----
fetch('/config')
  .then((r) => r.json())
  .then((c) => {
    show('pwWrap', c.requiresPassword);
    // Without the password this page can't go back by itself and ask there.
    if (!c.requiresPassword || !placeCode || !invitation()) return;
    show('inviteNote', true);
    setText(
      'inviteNote',
      `You have a place in game ${placeCode}. Enter the password to go back to it. ` +
        `Then you can stay, or move to game ${invitation()}.`
    );
  })
  .catch(() => {});

// Keep what was typed while this script was still loading.
$('nameInput').value ||= myName;
$('codeInput').value ||= myCode;

$('joinForm').addEventListener('submit', (e) => {
  e.preventDefault();
  if (joining) return;
  const name = $('nameInput').value.trim();
  const code = $('codeInput').value.trim();
  if (!/^\d{4}$/.test(code)) {
    showLoginError('Enter the 4-digit game code from your host.', 'codeInput');
    return;
  }
  if (!name) {
    showLoginError('Please enter a name.', 'nameInput');
    return;
  }
  showLoginError('');
  myName = name;
  myCode = code;
  myPassword = $('pwInput').value;
  localStorage.setItem('quizPlayerName', name);
  playerId = playerId || uuid();
  sessionStorage.setItem('quizPlayerId', playerId);
  setJoining(true);
  // Without a connection yet, the 'connect' handler sends it.
  if (socket.connected) sendJoin();
});

function sendJoin() {
  socket.emit('player:join', { playerId, name: myName, password: myPassword, code: myCode });
}

function setJoining(on) {
  if (joining === on) return;
  joining = on;
  showConnecting('joinBtn', on);
  if (on) announce('Connecting…');
}

function showLoginError(msg, field) {
  $('loginError').textContent = msg;
  ['codeInput', 'nameInput', 'pwInput'].forEach((id) => {
    if (id === field) $(id).setAttribute('aria-invalid', 'true');
    else $(id).removeAttribute('aria-invalid');
  });
  if (field) $(field).focus();
}

function showGame(on) {
  show('gameScreen', on);
  show('barGame', on);
  show('loginScreen', !on);
  show('siteNav', !on);
  show('siteFoot', !on);
}

// Give the place up: nothing left here can rejoin as this player.
function forgetPlace() {
  if (urlCode() === placeCode) setUrlCode('');
  playerId = null;
  myPublicId = null;
  placeCode = '';
  myCode = urlCode(); // perhaps an invitation to a new one
  myPassword = '';
  $('pwInput').value = '';
  $('codeInput').value = myCode;
  show('inviteNote', false);
  if (sessionStorage.getItem('quizPage') !== pageId) return;
  sessionStorage.removeItem('quizPlayerId');
  sessionStorage.removeItem('quizRoomCode');
}

// Nothing of the game stays on the page for whoever uses it next, not even hidden.
const blank = [...document.querySelectorAll('#gameScreen [id], #barGame span[id], #inviteAsk [id]')]
  .filter((el) => !$('soundToggle').contains(el))
  .map((el) => ({
    el,
    text: el.firstElementChild ? null : el.textContent,
    attributes: [...el.attributes].map((a) => [a.name, a.value])
  }));
function clearGame() {
  for (const { el, text, attributes } of blank) {
    if (text !== null) el.textContent = text;
    for (const { name } of [...el.attributes]) el.removeAttribute(name);
    for (const [name, value] of attributes) el.setAttribute(name, value);
  }
  clearTimeout(announcing);
  pending = [];
  $('live').textContent = '';
  answersDrawn = '';
  hiddenAnswers = [];
  picked = null;
  savedPick = null;
  lockSent = false;
  pickSent = false;
  pickLost = false;
}

function leaveGame(msg) {
  const wasIn = joined;
  entering = false;
  gameLook.reset();
  askLeave(false);
  show('inviteAsk', false);
  moving = false;
  joined = false;
  setJoining(false);
  prev = null;
  stopClock();
  show('conn', false);
  showGame(false);
  clearGame();
  showLoginError(msg);
  if (!wasIn) return;
  scrollTo(0, 0);
  if (msg) $('loginError').scrollIntoView({ block: 'nearest' });
}

socket.on('connect', () => {
  finishLeaving(); // before anything else
  if (joining) showLoginError(''); // it may say that the game can't be reached
  if (joined || joining) {
    sendJoin();
    return;
  }
  // After a reload: rejoin only if this tab has a place, and no password is needed.
  fetch('/config')
    .then((r) => r.json())
    .then((c) => {
      if (playerId && myName && placeCode && !c.requiresPassword && !joined && !joining) {
        socket.emit('player:join', { playerId, name: myName, code: placeCode });
      }
    })
    .catch(() => {});
});

socket.on('connect_error', () => {
  if (joining) setText('loginError', 'Can’t reach the game yet. Still trying…');
});

socket.on('disconnect', () => {
  moving = false;
  entering = false; // the join is sent again
  if (!joined) return;
  show('conn', true);
  announce('Connection lost. Reconnecting.');
  if (prev) render(prev);
});

socket.on('joinError', ({ reason, badCode, code }) => {
  if (moving) {
    notMoved(badCode ? 'There’s no game ' + invitation() : reason || 'Could not join');
    return;
  }
  // Only the end of the game itself costs the place in it: not a wrong password,
  // and not a wrong code for some other game.
  if (badCode && placeCode && (code || myCode) === placeCode) {
    forgetPlace();
    reason = 'That game is over.';
  }
  leaveGame(reason || 'Could not join.');
});

socket.on('roomClosed', () => {
  forgetPlace();
  leaveGame('The host closed this game.');
});

// Another tab joined with a copy of this tab's id and now holds the place.
socket.on('replaced', () => {
  forgetPlace();
  leaveGame('You’re now playing in another tab.');
});

// ---- Leaving ---- a second press confirms, without covering the game.
// Places given up here that the server has not confirmed yet, perhaps for want of a
// connection. It hears about them as soon as there is one.
let leaving = JSON.parse(sessionStorage.getItem('quizLeaving') || '[]');
function finishLeaving() {
  if (socket.connected) leaving.forEach((place) => socket.emit('player:finishLeaving', place));
}
socket.on('left', ({ playerId: gone }) => {
  leaving = leaving.filter((place) => place.playerId !== gone);
  if (leaving.length) sessionStorage.setItem('quizLeaving', JSON.stringify(leaving));
  else sessionStorage.removeItem('quizLeaving');
});
function askLeave(on) {
  show('leaveAsk', on);
  $('leaveBtn').setAttribute('aria-expanded', String(on));
}
$('leaveBtn').onclick = () => {
  const on = $('leaveAsk').hidden;
  askLeave(on);
  if (on) $('stayBtn').focus();
};
$('stayBtn').onclick = () => {
  askLeave(false);
  $('leaveBtn').focus();
};
$('leaveAsk').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') $('stayBtn').click();
});
$('leaveYes').onclick = () => {
  leaving.push({ playerId, code: placeCode });
  sessionStorage.setItem('quizLeaving', JSON.stringify(leaving));
  finishLeaving();
  forgetPlace();
  leaveGame('');
  myName = '';
  $('nameInput').value = '';
  localStorage.removeItem('quizPlayerName');
  announce('You left the game.');
  $('codeInput').focus();
};

// ---- An invitation to another game ---- opened in a tab that still has a place in
// this one. The address keeps the invitation until the player has answered.
let moving = false;
let focusNext = false; // put the focus on the heading once the next state is drawn
function invitation() {
  const code = urlCode();
  return code !== placeCode ? code : '';
}

function askInvitation() {
  const isNew = $('inviteAsk').hidden;
  setText(
    'inviteText',
    `You’re still in game ${placeCode}. This invitation is for game ${invitation()}.`
  );
  setText('inviteStay', 'Stay in game ' + placeCode);
  setText('inviteGo', 'Leave and join ' + invitation());
  show('inviteGo', true);
  show('inviteAsk', true);
  if (isNew) $('inviteStay').focus();
}

function notMoved(why) {
  moving = false;
  setText('inviteText', why.replace(/\.$/, '') + '. You’re still in game ' + placeCode + '.');
  setUrlCode(placeCode);
  show('inviteGo', false);
  $('inviteStay').focus();
  announce($('inviteText').textContent);
}

$('inviteStay').onclick = () => {
  if (moving) return;
  setUrlCode(placeCode);
  show('inviteAsk', false);
  refit(true); // the space is free again
  if (prev) focusHeading(prev, prev.phase === 'login' || prev.phase === 'ready');
  else focusNext = true;
};
// The place here is given up by the server, once the other game has let us in.
$('inviteGo').onclick = () => {
  if (moving || !socket.connected) return;
  moving = true;
  const code = invitation();
  socket.emit('player:join', { playerId, name: myName, password: myPassword, code });
};

// The server's answer can come before the lettering of the game's look: the form then
// stays a moment longer, so that the game is never seen in another look.
let entering = false;
let heldState = null;
socket.on('joined', (place = {}) => {
  if (!$('gameScreen').hidden) return enterGame(place);
  entering = true;
  heldState = null;
  gameLook.change(place.look, () => {
    if (!entering) return;
    entering = false;
    enterGame(place);
    if (heldState) showState(heldState);
    heldState = null;
  });
});

function enterGame({ publicId, name, code, pick = null }) {
  if (!$('conn').hidden) {
    show('conn', false);
    announce('Connected again.');
  }
  const before = placeCode;
  lockSent = false;
  pickSent = false;
  joinPick = pick;
  joined = true;
  setJoining(false);
  myPublicId = publicId || null;
  if (name) myName = name;
  placeCode = code || myCode;
  myCode = placeCode;
  sessionStorage.setItem('quizPlayerId', playerId);
  sessionStorage.setItem('quizRoomCode', placeCode);
  setText('barCode', placeCode);
  showGame(true);
  const moved = moving && placeCode !== before;
  moving = false;
  if (moved) {
    focusNext = true;
    prev = null; // nothing of the first game counts here
    answersDrawn = '';
    announce('You’re now in game ' + placeCode + '.');
  }
  if (before === placeCode && invitation()) {
    askInvitation();
  } else {
    show('inviteAsk', false);
    setUrlCode(placeCode);
  }
}

socket.on('state', (s) => {
  if (entering) {
    heldState = s;
    return;
  }
  if (joined) showState(s);
});
function showState(s) {
  render(s);
  gameLook.change(s.look);
  gameLook.prepare(s.nextLook);
  gameLook.remember(placeCode, s.look, s.requiresPassword);
}
// Another font has letters of another width. Who has scrolled stays there; otherwise the
// answer and its explanation are brought on screen again.
gameLook.onChange = () => {
  const at = scrollY;
  const seen = whySeen;
  const placed = prev && prev.phase === 'reveal' && at === revealAt;
  if (placed) scrollTo(0, 0);
  refit(true);
  if (!at || placed) return;
  whySeen = seen;
  scrollTo(0, at);
  if (prev && prev.phase === 'reveal') updateWhyMore();
};

// The server's answer to a first pick.
socket.on('pick', ({ question, saved, answer }) => {
  if (!prev || prev.questionNumber !== question) return;
  pickSent = false;
  if (saved) {
    savedPick = answer;
    announce('Pick saved: ' + KEYS[answer] + '.');
  }
  if (prev.phase === 'question') renderAction(prev, myTeam(prev), isOpen(prev, myTeam(prev)));
});

// ---- Rendering ----
// Something to choose here: a first pick, or then the team's answer.
function isOpen(s, team) {
  return s.phase === 'question' && !!team && !s.votes[team] && !isAlone(s, team);
}
// Alone in the team there is nobody to pick apart from.
const isAlone = (s, team) =>
  s.step === 'think' && !!team && s.progress[team].of < 2 && !s.progress[team].notAlone;

function myTeam(s) {
  const me = s.players.find((p) => p.id === myPublicId);
  return me ? me.team : null;
}
const other = (t) => (t === 'A' ? 'B' : 'A');
const scoreLine = (s) =>
  s.teams.A.name + ' ' + s.teams.A.score + ', ' + s.teams.B.name + ' ' + s.teams.B.score + '.';

function render(s) {
  const team = myTeam(s);
  const waiting = s.phase === 'login' || s.phase === 'ready';
  const revealed = (s.phase === 'reveal' || s.phase === 'gameover') && !!s.lastReveal;
  const newQuestion =
    s.phase === 'question' &&
    (!prev || prev.phase !== 'question' || prev.questionNumber !== s.questionNumber);
  if (newQuestion) {
    picked = null;
    lockSent = false;
    savedPick = null;
    pickSent = false;
    pickLost = false;
  }
  // From picking alone to talking: a fresh start, with nothing selected.
  const newStep = s.phase === 'question' && !newQuestion && prev.step !== s.step;
  if (newStep) {
    pickLost = picked !== null && picked !== savedPick;
    picked = null;
    savedPick = null;
    pickSent = false;
  }
  if (joinPick !== undefined) {
    if (s.step === 'think') {
      savedPick = joinPick;
      if (picked === null) picked = joinPick;
    }
    joinPick = undefined;
  }
  const newPhase = newQuestion || newStep || !prev || prev.phase !== s.phase;
  // An update can remove the control that has focus; note it before drawing.
  const hadFocus = focusNext || $('gameScreen').contains(document.activeElement);
  focusNext = false;

  playSounds(s, team);
  setText(
    'teamHeading',
    team ? s.teams[team].name : waiting ? 'In the lobby' : 'Watching this match'
  );
  setText('teamPre', team ? 'You’re on ' : '');
  renderTeams(s, team, revealed);
  updateCountdown(s);

  show('lobbyPanel', waiting);
  if (waiting) renderLobby(s, team);

  show('qpanel', !!s.current && (s.phase === 'question' || revealed));
  if (s.current && !$('qpanel').hidden) renderQuestion(s, team, revealed);

  show('outcome', s.phase === 'gameover');
  show('recapPanel', s.phase === 'gameover');
  if (s.phase === 'gameover') {
    teamsUi.renderWinner(s, $('outcome'), 'h2', team);
    if (!prev || prev.phase !== 'gameover') {
      renderRecap(s, $('recapPanel'), team);
      $('recapPanel').removeAttribute('style'); // visibility is handled by [hidden] here
    }
  }

  // Each phase starts with its important part: the lobby, the team, the question
  // and the winner are at the top. Updates within a phase leave the page alone.
  if (newPhase) scrollTo(0, 0);

  // Last, when nothing of the phase before is left on the page to be measured.
  // Starts again for a new question; after that only shrinks, so nothing jumps.
  if (s.phase === 'question') fitQuestion(s, team, isOpen(s, team), newQuestion || newStep);

  // The browser mustn't shift the page by itself here: that would look like a reader's scroll.
  document.documentElement.style.overflowAnchor = s.phase === 'reveal' ? 'none' : '';
  if (s.phase === 'reveal' && revealed) {
    if (newPhase) placeReveal();
    updateWhyMore();
  }
  if (s.phase !== 'reveal') show('whyMore', false);
  if (s.phase === 'gameover') sizeQuestion(0); // the result is read by scrolling

  announceChanges(s, team, newQuestion, newStep);

  // Never take focus from a control that is still there. Rescue lost focus, and
  // let focus on the heading of the last phase move on to the new one.
  if (hadFocus) {
    const el = document.activeElement;
    const lost = !el || el === document.body || !el.getClientRects().length;
    if (lost || (newPhase && el.tabIndex === -1)) focusHeading(s, waiting);
  }
  prev = s;
}

// ---- Reveal ---- the verdict and its explanation come after the answers.
function sizeQuestion(step) {
  $('qpanel').style.setProperty('--room', String(FITS[step][0]));
  $('qpanel').style.setProperty('--type', String(FITS[step][1]));
}

// Everything on screen, at the largest size that allows it. If nothing does, scroll
// past the question, but keep the correct answer in view: a cue then leads to the
// rest. The verdict is always shown.
let whySeen = false;
let revealAt = 0; // where that put the page
function placeReveal() {
  showReveal();
  revealAt = scrollY;
}
function showReveal() {
  whySeen = false;
  const view = document.documentElement.clientHeight;
  const end = (id) => $(id).getBoundingClientRect().bottom + scrollY + 8;
  const correct = () =>
    document.querySelector('.answer.correct').getBoundingClientRect().top + scrollY - 8;
  const fits = (from) =>
    FITS.some((_, step) => {
      sizeQuestion(step);
      return end('result') - from() <= view;
    });
  // The line of first picks takes room. If need be, the line with the topic makes some.
  $('qpanel').removeAttribute('data-tight');
  if (fits(() => 0)) return;
  if (!$('firstLine').hidden) {
    $('qpanel').setAttribute('data-tight', '');
    if (fits(() => 0)) return;
  }
  if (fits(correct)) return scrollTo(0, Math.ceil(end('result') - view));
  const verdict = end('verdict') + WHY_CUE - view;
  scrollTo(0, Math.ceil(Math.max(Math.min(correct(), end('result') - view), verdict, 0)));
}

// The cue goes for good once the player has seen the end of the explanation.
const WHY_CUE = 52; // its height, in play.css
function updateWhyMore() {
  if (!$('result').getClientRects().length) return;
  const below = $('why').getBoundingClientRect().bottom > innerHeight + 1;
  if (!below) whySeen = true;
  const on = !whySeen;
  if (!on && document.activeElement === $('whyBtn')) $('why').focus({ preventScroll: true });
  show('whyMore', on);
}
$('whyBtn').onclick = () => {
  const box = $('result').getBoundingClientRect();
  $('why').focus({ preventScroll: true });
  scrollBy(0, Math.ceil(Math.min(box.bottom + 8 - innerHeight, box.top - 8)));
};
addEventListener('scroll', () => prev && prev.phase === 'reveal' && updateWhyMore(), {
  passive: true
});

function focusHeading(s, waiting) {
  let el = $(waiting ? 'lobbyTitle' : s.phase === 'reveal' ? 'verdict' : 'qtext');
  if (s.phase === 'gameover') {
    el = $('outcome').querySelector('.winner-name');
    el.tabIndex = -1;
  }
  el.focus({ preventScroll: true });
}

function playSounds(s, team) {
  const last = prev && prev.phase;
  if (!prev || s.phase === last) return;
  if (s.phase === 'reveal' && s.lastReveal) {
    quizSound.reveal(team ? !!s.lastReveal.results[team] : null);
  } else if (s.phase === 'gameover') {
    quizSound.fanfare();
  }
}

function renderLobby(s, team) {
  const drawn = s.phase === 'ready';
  setText('winTarget', teamsUi.winRule(s));
  show('rulePick', !!s.pickFirst);
  if (s.pickFirst) {
    setText(
      'rulePick',
      'First, everyone picks an answer alone, in ' +
        s.pickSeconds +
        ' seconds. Then your team sees how many chose each answer. Names are never shown, ' +
        'but in a small team, or if you all pick the same, the numbers can give it away.'
    );
  }
  const note = drawn && s.pickFirst ? smallTeamNote(teamSize(s, team)) : '';
  show('smallTeam', !!note);
  setText('smallTeam', note);
  setText(
    'lobbyTitle',
    !drawn
      ? 'Waiting for the host to draw teams…'
      : team
        ? 'You’re on ' + s.teams[team].name
        : 'Teams are set'
  );
  const stack = (s.stacks || []).find((st) => st.id === s.stackId);
  setText(
    'lobbySet',
    drawn
      ? team
        ? 'Waiting for the host to start.'
        : 'You are not in a team this round. You can watch.'
      : stack
        ? 'Question set: ' + stack.name
        : ''
  );
  const list = drawn ? s.players.filter((p) => team && p.team === team) : s.players;
  show('lobbyLabel', list.length > 0);
  show('lobbyList', list.length > 0);
  setText('lobbyLabel', drawn ? 'Your team' : 'Players in lobby (' + list.length + ')');
  $('lobbyList').replaceChildren(
    ...list.map((p) => {
      const li = document.createElement('li');
      li.textContent = p.name + (p.id === myPublicId ? ' (you)' : '');
      return li;
    })
  );
}

function renderTeams(s, team, revealed) {
  let q = null;
  if (revealed) q = { revealed, votes: s.teamVotes || {}, results: s.lastReveal.results };
  else if (s.phase === 'question') q = { revealed: false };
  teamsUi.renderTeams(s, q, team);
  // After the match the winner block has the score.
  const over = s.phase === 'gameover';
  show('barCodeWrap', !over);
  show('target', !over);
  $('gameScreen').toggleAttribute('data-over', over);
  setText('target', teamsUi.winRule(s));
}

function renderQuestion(s, team, revealed) {
  const q = s.current;
  const own = typeof s.ownVote === 'number' ? s.ownVote : null;
  const open = isOpen(s, team);
  const first = revealed && team && s.first ? s.first[team] : null;

  $('qpanel').toggleAttribute('data-step', !!s.step);
  if (s.phase !== 'reveal') $('qpanel').removeAttribute('data-tight');
  show('stepRow', !!s.step);
  if (s.step) setText('stepLine', stepText(s, team));
  // Seen in wide windows, where the two steps would otherwise look much the same.
  const step = { think: 'First picks', discuss: 'Team answer' }[s.step];
  setText(
    'qmeta',
    [step, q.topic, q.difficulty, 'question ' + s.questionNumber].filter(Boolean).join(' · ')
  );
  setText('qtext', q.text);
  $('qtext').toggleAttribute('data-long', q.text.length > 80);
  $('qtext').toggleAttribute('data-done', revealed);

  // Redraw the answers only when they really change, so an update from
  // another player never resets a selection or drops keyboard focus.
  const key = JSON.stringify([
    s.questionNumber,
    q.text,
    open,
    own,
    revealed,
    s.teams.A.name,
    s.teams.B.name,
    s.step,
    s.counts
  ]);
  if (key !== answersDrawn) {
    answersDrawn = key;
    $('qoptions').replaceChildren(open ? openAnswers(s) : closedAnswers(s, team, own, revealed));
  }

  show('actRow', s.phase === 'question');
  show('lockBtn', open);

  show('result', revealed);
  if (revealed) {
    setText('verdict', verdictText(s, team));
    setText('why', q.explanation || '');
    show('firstLine', !!first);
    $('verdictRow').toggleAttribute('data-first', !!first);
    if (first) {
      const locked = !!s.teamVotes && typeof s.teamVotes[team] === 'number';
      setText('firstLong', teamsUi.firstStory(first, s.lastReveal.results[team], locked));
      setText('firstShort', teamsUi.firstShort(first));
    }
  }
  teamsUi.wrapCode($('qpanel'));
}

// ---- First picks ----
// The line above the question, in narrow windows.
function stepText(s, team) {
  if (s.step === 'think') {
    if (isAlone(s, team)) return 'Time to think';
    if (!team) return 'First picks';
    const { picked: n, of } = s.progress[team];
    return 'First picks · ' + n + ' of ' + of + ' picked';
  }
  return countsText(s) || 'Discussion';
}
// Before it, the question's number, as long as they fit on one line.
function numberStep(s) {
  const n = s.questionNumber;
  setText('stepNumber', '');
  const line = $('stepRow').offsetHeight;
  for (const number of ['Question ' + n + ' · ', 'Q' + n + ' · ', '']) {
    setText('stepNumber', number);
    if ($('stepRow').offsetHeight <= line) return;
  }
}
function countsText(s) {
  const c = s.counts;
  if (!c || c.alone) return '';
  if (c.total === 0) return 'First picks: none';
  if (!c.by) return 'First picks: only one, so not shown';
  return 'First picks: ' + c.by.map((n, i) => KEYS[i] + ' ' + n).join(', ');
}
function countTag(s, i) {
  const el = document.createElement('span');
  el.className = 'count';
  el.textContent = teamsUi.plural(s.counts.by[i], 'pick');
  return el;
}
function thinkHint(s, team) {
  const note = smallTeamNote(s.progress[team].of);
  return (
    'Pick on your own first. ' + (note || 'Your team sees how many chose each answer, not who.')
  );
}
const teamSize = (s, team) => s.players.filter((p) => team && p.team === team).length;
function smallTeamNote(size) {
  if (size === 2) return 'With only 2 of you, your teammate will know your pick.';
  if (size === 3) return 'With only 3 of you, your team may guess who picked what.';
  return '';
}
// In the last seconds this takes the hint's place, so it keeps the hint's warnings.
function warnText(s, team, chosen) {
  if (s.step === 'think') {
    const note = smallTeamNote(s.progress[team].of);
    const what = chosen ? 'Your pick only counts once it’s saved.' : 'Pick an answer and save it.';
    return what + (note && ' ' + note);
  }
  if (chosen) return WARN_PICKED;
  return (pickLost ? 'Your last pick wasn’t saved. ' : '') + 'Agree on an answer and lock it in.';
}
function talkHint(c) {
  if (pickLost)
    return 'The step ended before your last pick was saved. Talk it over, then lock in an answer.';
  if (!c || c.alone) return 'Choose your answer and lock it in. Once locked, it can’t be changed.';
  if (c.total === 0)
    return 'Nobody picked. Talk it over from the start, then lock in one answer for the team.';
  if (c.total === 1)
    return 'Only one person picked, so it isn’t shown. Talk it over, then lock in one answer.';
  return 'Talk it over. Then one of you locks in the team’s answer. It can’t be changed.';
}

function answerShell(tag, text, i) {
  const el = document.createElement(tag);
  el.className = 'answer';
  const k = document.createElement('span');
  k.className = 'key';
  k.textContent = KEYS[i];
  const t = document.createElement('span');
  t.className = 'txt';
  t.textContent = text;
  el.append(k, t);
  return el;
}

function answerList(tag, q) {
  const list = document.createElement(tag);
  list.className = 'answers';
  // Side by side only when all four are short; CSS applies it on wide screens.
  list.toggleAttribute(
    'data-short',
    q.options.every((o) => o.length <= 40)
  );
  return list;
}

function openAnswers(s) {
  const q = s.current;
  const set = document.createElement('fieldset');
  const legend = document.createElement('legend');
  legend.className = 'sr';
  legend.textContent = s.step === 'think' ? 'Your own pick' : 'Your team’s answer';
  const list = answerList('div', q);
  q.options.forEach((opt, i) => {
    const label = answerShell('label', opt, i);
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'answer';
    input.value = String(i);
    input.checked = picked === i;
    input.onchange = () => {
      picked = i;
      if (prev) renderAction(prev, myTeam(prev), true);
    };
    label.prepend(input);
    if (s.counts && s.counts.by) label.append(countTag(s, i));
    list.append(label);
  });
  set.append(legend, list);
  return set;
}

function closedAnswers(s, team, own, revealed) {
  const list = answerList('ul', s.current);
  list.setAttribute('role', 'list');
  list.classList.toggle('revealed', revealed);
  s.current.options.forEach((opt, i) => {
    const li = answerShell('li', opt, i);
    const tags = [];
    if (revealed) {
      const correct = i === s.lastReveal.correct;
      const tv = s.teamVotes || {};
      const by = ['A', 'B'].filter((t) => tv[t] === i);
      li.classList.add(correct ? 'correct' : by.length ? 'wrong' : 'plain');
      if (correct) tags.push(['i-tick', 'Correct answer']);
      by.forEach((t) =>
        tags.push([
          correct ? null : 'i-cross',
          (t === team ? 'Your team' : s.teams[t].name) + ' chose this'
        ])
      );
    } else if (i === own) {
      li.classList.add('locked');
      tags.push(['i-lock', 'Your team’s answer']);
    }
    if (s.counts && s.counts.by) li.append(countTag(s, i));
    if (tags.length) {
      const box = document.createElement('span');
      box.className = 'tags';
      tags.forEach(([icon, text]) => {
        const tag = document.createElement('span');
        tag.className = 'tag';
        if (icon) tag.append(svgIcon(icon));
        tag.append(text);
        box.append(tag);
      });
      li.append(box);
    }
    list.append(li);
  });
  return list;
}

function svgIcon(id) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(NS, 'use');
  use.setAttribute('href', '#' + id);
  svg.append(use);
  return svg;
}

// ---- Fit ---- the question, the answers and the lock bar on screen together.
// Tighter spacing first, then smaller text (play.css keeps answers at 1rem or more).
const FITS = [1, 0.8, 0.6, 0.4].map((room) => [room, 1]);
for (let pct = 95; pct >= 35; pct -= 5) FITS.push([0.4, pct / 100]);
let fitStep = 0;

function fitQuestion(s, team, open, fresh) {
  if (fresh) {
    fitStep = 0;
    moreSeen = false;
  }
  if (s.step) numberStep(s);
  plainBar();
  const act = $('actRow');
  const fits = () => {
    const end = $('qoptions').getBoundingClientRect().bottom + scrollY;
    const gap = parseFloat(getComputedStyle(act).marginTop);
    return end + gap + act.offsetHeight <= document.documentElement.clientHeight;
  };
  // The lock bar grows during a question: try all it may say, each text beside the
  // button it is shown with, because a wider button leaves the text less room.
  const thinking = s.step === 'think';
  const hint = (button, text) => () => {
    setText('lockBtn', button);
    setText('actHint', text);
    show('actHint', true);
    show('actTime', secondsLeft() !== null);
    show('warn', false);
  };
  const warning = (button, chosen) => () => {
    setText('lockBtn', button);
    setText('warnTime', '10 seconds left.');
    setText('warnText', warnText(s, team, chosen));
    show('actHint', false);
    show('actTime', false);
    show('warn', true);
  };
  const none = s.step === 'discuss' ? CHOOSE : 'Pick an answer';
  const chosen = thinking ? 'Change my pick to D' : 'Lock in D for the team';
  const states = [];
  if (open) {
    states.push(hint(chosen, thinking ? thinkHint(s, team) : HINT_PICKED));
    if (s.step === 'discuss') states.push(hint(none, talkHint(s.counts)));
    if (secondsLeft() !== null) states.push(warning(chosen, true), warning(none, false));
  } else states.push(() => drawAction(s, team, open)); // it won't change any more
  for (; ; fitStep++) {
    sizeQuestion(fitStep);
    const ok = states.every((state) => {
      state();
      return fits();
    });
    if (ok || fitStep === FITS.length - 1) break;
  }
  renderAction(s, team, open);
}

function refit(fresh) {
  if (!prev || $('qpanel').hidden) return;
  if (prev.phase === 'reveal') {
    if (fresh && !$('result').hidden) placeReveal();
    updateWhyMore();
  }
  if (prev.phase !== 'question') return;
  const team = myTeam(prev);
  fitQuestion(prev, team, isOpen(prev, team), fresh);
}
// Scrolling on a phone hides the address bar, which also resizes the window:
// the text must not grow under the reader's finger.
let fitWidth = innerWidth;
addEventListener('resize', () => {
  refit(innerWidth !== fitWidth || scrollY === 0);
  fitWidth = innerWidth;
});
document.fonts.ready.then(() => refit(true));

// ---- More answers below ---- a cue in the lock bar while it hides an answer,
// gone for good once the player has scrolled to the last one.
let moreSeen = false;
let hiddenAnswers = [];

// The bar as it is without the cue. The cue stays in the page, to keep its focus.
function plainBar() {
  $('actRow').removeAttribute('data-more');
  $('actRow').removeAttribute('data-tight');
  $('moreBtn').style.position = 'absolute';
}
const answerEnd = (el) =>
  Math.max(...[...el.children].map((part) => part.getBoundingClientRect().bottom));

function coveredAnswers() {
  const top = $('actRow').getBoundingClientRect().top;
  return [...document.querySelectorAll('#qoptions .answer')].filter(
    (el) => answerEnd(el) > top + 1
  );
}

function updateMore() {
  if (!$('actRow').getClientRects().length) return;
  plainBar();
  const before = hiddenAnswers;
  hiddenAnswers = coveredAnswers();
  if (hiddenAnswers.length && !$('warn').hidden) {
    $('actRow').setAttribute('data-tight', '');
    hiddenAnswers = coveredAnswers();
  }
  if (!hiddenAnswers.length && scrollY > 0) moreSeen = true;
  const on = hiddenAnswers.length > 0 && !moreSeen;
  const hadFocus = document.activeElement === $('moreBtn');
  show('moreBtn', on);
  $('moreBtn').style.position = '';
  // The time left and "Locked in" stay readable next to the cue.
  const beside = !$('warn').hidden || $('lockBtn').hidden;
  if (on) $('actRow').setAttribute('data-more', beside ? 'beside' : 'instead');
  else if (hadFocus) focusAnswer(before.find((el) => el.isConnected));
}

function focusAnswer(el) {
  const target = (el && el.querySelector('input')) || el || $('qtext');
  if (target === el) el.tabIndex = -1; // locked answers have nothing to focus
  target.focus({ preventScroll: true });
}

$('moreBtn').onclick = () => {
  const [first] = hiddenAnswers;
  if (!first) return;
  plainBar();
  const last = hiddenAnswers[hiddenAnswers.length - 1].getBoundingClientRect().bottom;
  const need = last + 8 - $('actRow').getBoundingClientRect().top;
  // Never past the first hidden answer; if more is left, the cue stays.
  scrollBy(0, Math.ceil(Math.min(need, first.getBoundingClientRect().top - 8)));
  focusAnswer(first);
  updateMore();
};
addEventListener('scroll', updateMore, { passive: true });

const HINT_PICKED =
  'Only you can see your pick. Has everyone had a say? Once locked, it can’t be changed.';
const HINT_CHOSEN =
  'Only you see your choice. Has everyone had a say? Once locked, it can’t be changed.';
const HINT_ALONE =
  'You’re on your own in this team, so there’s no first pick. Use this time to think.';
const CHOOSE = 'Choose the team’s answer';
const WARN_PICKED = 'Your pick only counts once it’s locked in.';

function renderAction(s, team, open) {
  drawAction(s, team, open);
  updateMore();
}

// While everyone picks alone: the same bar, for this player's own pick.
function drawPick(s, team) {
  const saved = savedPick !== null && picked === savedPick;
  const ready = picked !== null && !saved && !pickSent && socket.connected;
  $('lockBtn').setAttribute('aria-disabled', String(!ready));
  let label = 'Pick an answer';
  if (pickSent) label = 'Saving…';
  else if (saved) label = 'Pick saved: ' + KEYS[picked];
  else if (savedPick !== null) label = 'Change my pick to ' + KEYS[picked];
  else if (picked !== null) label = 'Save my pick: ' + KEYS[picked];
  setText('lockBtn', label);
  const soon = !saved && !pickSent && secondsLeft() <= 10;
  show('warn', soon);
  show('actHint', !soon);
  show('actTime', !soon);
  if (soon) {
    const left = secondsLeft();
    setText('warnTime', left + (left === 1 ? ' second left.' : ' seconds left.'));
    setText('warnText', warnText(s, team, picked !== null));
    return;
  }
  setText(
    'actHint',
    saved ? 'Saved. You can still change it until this step ends.' : thinkHint(s, team)
  );
}

function drawAction(s, team, open) {
  if (open && s.step === 'think') return drawPick(s, team);
  const ready = open && picked !== null && !lockSent && socket.connected;
  $('lockBtn').setAttribute('aria-disabled', String(!ready));
  setText(
    'lockBtn',
    lockSent
      ? 'Locking in…'
      : picked === null
        ? s.step
          ? CHOOSE
          : 'Pick an answer'
        : 'Lock in ' + KEYS[picked] + ' for the team'
  );
  const soon = open && !lockSent && secondsLeft() !== null && secondsLeft() <= 10;
  show('warn', soon);
  show('actHint', !soon);
  show('actTime', secondsLeft() !== null && !soon);
  if (soon) {
    const left = secondsLeft();
    setText('warnTime', left + (left === 1 ? ' second left.' : ' seconds left.'));
    setText('warnText', warnText(s, team, picked !== null));
    return;
  }
  let hint;
  if (!team) hint = 'You are watching this round. You’ll get a team at the next draw.';
  else if (isAlone(s, team)) hint = HINT_ALONE;
  else if (!open) hint = 'Locked in. Waiting for ' + s.teams[other(team)].name + '.';
  else if (s.step) hint = picked === null ? talkHint(s.counts) : HINT_CHOSEN;
  else if (picked === null)
    hint = 'Talk it over first. One answer per team, and it can’t be changed.';
  else hint = HINT_PICKED;
  setText('actHint', hint);
}

$('lockBtn').onclick = () => {
  if ($('lockBtn').getAttribute('aria-disabled') === 'true' || !prev) return;
  if (prev.step === 'think') {
    pickSent = true;
    socket.emit('player:pick', { answer: picked, question: prev.questionNumber });
    renderAction(prev, myTeam(prev), true);
    return;
  }
  lockSent = true;
  socket.emit('team:vote', { answer: picked, question: prev.questionNumber });
  renderAction(prev, myTeam(prev), true);
};

function verdictText(s, team) {
  const r = s.lastReveal.results;
  if (!team) return 'The answer is ' + KEYS[s.lastReveal.correct] + '.';
  if (r[team]) return 'Your team got it. +1 point';
  const v = s.teamVotes ? s.teamVotes[team] : null;
  return typeof v === 'number' ? 'Not this time. 0 points' : 'No answer locked in. 0 points';
}

function outcomeText(s, team) {
  const { A, B } = s.teams;
  if (!s.winner) return 'Match over. It’s a tie, ' + A.score + '–' + B.score + '.';
  const w = s.teams[s.winner];
  const l = s.teams[other(s.winner)];
  const who = s.winner === team ? 'Your team wins' : 'Winner: ' + w.name;
  return 'Match over. ' + who + ', ' + w.score + '–' + l.score + '.';
}

function announceChanges(s, team, newQuestion, newStep) {
  if (!prev) {
    if (s.phase !== 'question') return;
  } else if (s.phase === 'ready' && (prev.phase !== 'ready' || myTeam(prev) !== team)) {
    announce(team ? 'Teams are set. You’re on ' + s.teams[team].name + '.' : 'Teams are set.');
    if (s.pickFirst) announce(smallTeamNote(teamSize(s, team)));
  } else if (s.phase === 'login' && prev.phase !== 'login') {
    announce('New match. Waiting for the host to draw teams.');
  }

  if (newQuestion) {
    announce('Question ' + s.questionNumber + '. ' + s.current.text);
    if (s.step === 'think' && isOpen(s, team)) announce('Pick your own answer first.');
    return;
  }
  if (newStep) {
    if (pickLost) announce('The step ended before your last pick was saved.');
    const counts = countsText(s);
    const now = !team
      ? 'Now the teams talk it over.'
      : teamSize(s, team) < 2
        ? 'Now choose your answer and lock it in.'
        : 'Now talk it over with your team.';
    announce((counts ? counts + '. ' : '') + now);
    return;
  }
  if (!prev) return;

  if (s.phase === 'question') {
    ['A', 'B'].forEach((t) => {
      if (!s.votes[t] || prev.votes[t]) return;
      announce(
        t === team
          ? 'Your team locked in ' + KEYS[s.ownVote] + ', ' + s.current.options[s.ownVote] + '.'
          : 'Locked in: ' + s.teams[t].name + '.'
      );
    });
  }
  const over = s.phase === 'gameover' && prev.phase !== 'gameover';
  const justRevealed = s.lastReveal && (s.phase === 'reveal' || over) && prev.phase === 'question';
  if (justRevealed) {
    const c = s.lastReveal.correct;
    announce(
      'Correct answer: ' +
        KEYS[c] +
        ', ' +
        s.current.options[c] +
        '. ' +
        (team ? verdictText(s, team) + '. ' : '') +
        ($('firstLine').hidden ? '' : $('firstLong').textContent + ' ') +
        (s.current.explanation || '') +
        ' ' +
        (over ? '' : scoreLine(s))
    );
  }
  if (over) announce(outcomeText(s, team));
}

// ---- Clock ---- shown every second, announced only at 30 and 10 seconds.
let cdTimer = null;
let cdDeadline = null;
let cdLast = null;
function secondsLeft() {
  return cdDeadline ? Math.max(0, Math.ceil((cdDeadline - Date.now()) / 1000)) : null;
}
function stopClock() {
  clearInterval(cdTimer);
  cdTimer = null;
  cdDeadline = null;
  cdLast = null;
}
function updateCountdown(s) {
  const deadline = s.phase === 'question' ? s.deadline : null;
  show('timeLabel', !!deadline);
  if (deadline === cdDeadline) return;
  stopClock();
  if (!deadline) return;
  cdDeadline = deadline;
  cdTimer = setInterval(tick, 250);
  tick();
}
function tick() {
  const left = secondsLeft();
  if (left === cdLast) return;
  const before = cdLast;
  cdLast = left;
  const clock = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');
  setText('countdown', clock);
  setText('actTime', clock);
  if (before === null || !prev || prev.phase !== 'question') return;
  const team = myTeam(prev);
  const open = isOpen(prev, team);
  const passed = (n) => before > n && left <= n;
  if (left <= 10) renderAction(prev, team, open);
  if (passed(10)) {
    // The box and its sound are only for a team that still has to lock.
    const warned = !$('warn').hidden;
    if (warned) quizSound.soon();
    announce('10 seconds left.' + (warned ? ' ' + $('warnText').textContent : ''));
  } else if (passed(30)) {
    announce('30 seconds left.');
  }
}

// ---- Ready ---- Join may have been pressed while this script was loading.
window.earlyJoin.appReady = true;
if (window.earlyJoin.tapped) {
  showConnecting('joinBtn', false);
  $('joinForm').requestSubmit();
}
