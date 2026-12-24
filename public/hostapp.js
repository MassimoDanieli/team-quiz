'use strict';
const socket = io();

let hostToken = sessionStorage.getItem('quizHostToken') || '';
let signIn = null; // sent, or waiting for a connection, and not answered yet
let prev = null; // last state, to work out what changed
let phaseAt = 0; // when the phase last changed
let pwPending = false;
let answerShown = false; // hidden again on every new question, for shared screens

const $ = (id) => document.getElementById(id);
const show = (id, on) => ($(id).hidden = !on);
function setText(id, text) {
  if ($(id).textContent !== text) $(id).textContent = text;
}
function announce(text) {
  $('live').textContent = text;
}

// ---- Signing in ----
if (!hostToken) show('hostLogin', true);

socket.on('connect', () => {
  if (!$('conn').hidden) {
    show('conn', false);
    announce('Connected again.');
  }
  if (signIn) {
    setText('hostLoginError', ''); // it may say that the server can't be reached
    socket.emit('admin:login', signIn);
  } else if (hostToken) socket.emit('admin:resume', { token: hostToken });
});

socket.on('connect_error', () => {
  if (signIn) setText('hostLoginError', 'Can’t reach the server yet. Still trying…');
});

// Holds a sign-in until the server has answered it.
function setSignIn(details) {
  signIn = details;
  showConnecting('hostLoginBtn', !!details);
}

socket.on('disconnect', () => {
  if ($('hostApp').hidden) return;
  show('conn', true);
  announce('Connection lost. Reconnecting.');
});

socket.on('adminAuthOk', ({ code, token } = {}) => {
  setSignIn(null);
  if (token) {
    hostToken = token;
    sessionStorage.setItem('quizHostToken', token);
  }
  if (code) {
    setText('roomCode', code);
    $('roomLink').value = location.origin + '/?room=' + code;
    $('bigScreenLink').href = '/spectate.html?room=' + code;
  }
  $('hostPw').value = '';
  show('hostLogin', false);
  show('hostApp', true);
  show('signOutBtn', true);
});

function forgetSession() {
  hostToken = '';
  sessionStorage.removeItem('quizHostToken');
}

// If the room vanished (server restart, idle sweep), start again cleanly.
socket.on('roomClosed', () => location.reload());

socket.on('adminAuthError', ({ reason }) => {
  setSignIn(null);
  forgetSession();
  prev = null;
  show('hostApp', false);
  show('signOutBtn', false);
  show('conn', false);
  show('hostLogin', true);
  $('siteFoot').removeAttribute('data-quiet');
  setText('hostLoginError', reason || 'Sign-in failed');
});

$('loginForm').onsubmit = (e) => {
  e.preventDefault();
  if (signIn) return;
  const username = $('hostUser').value.trim();
  const password = $('hostPw').value;
  if (!username || !password) {
    setText('hostLoginError', 'Enter your username and password.');
    $(username ? 'hostPw' : 'hostUser').focus();
    return;
  }
  setText('hostLoginError', '');
  setSignIn({ username, password });
  announce('Connecting…');
  // Without a connection yet, the 'connect' handler sends it.
  if (socket.connected) socket.emit('admin:login', signIn);
};

$('signOutBtn').onclick = () => {
  socket.emit('admin:logout');
  forgetSession();
  location.reload();
};

$('copyLinkBtn').onclick = () => {
  $('roomLink').select();
  if (navigator.clipboard) navigator.clipboard.writeText($('roomLink').value).catch(() => {});
  setText('copyLinkBtn', 'Copied');
  setTimeout(() => setText('copyLinkBtn', 'Copy'), 1500);
};

// ---- The main action ---- one button, one place, one step per phase.
const stillOpen = (s) => ['A', 'B'].filter((t) => !s.votes[t]).map((t) => s.teams[t].name);
const enough = (s) => s.players.length >= 2;
const STEPS = {
  login: {
    title: () => 'Waiting for players',
    label: 'Draw teams',
    event: 'host:drawTeams',
    ready: enough,
    hint: (s) =>
      enough(s)
        ? 'Draw teams once everyone has joined.'
        : 'Share the game code. You need at least 2 players to draw teams.'
  },
  ready: {
    title: () => 'Teams are set',
    label: 'Start game',
    event: 'host:start',
    hint: () => 'Players can see their team. If someone joined late, redraw first.'
  },
  question: {
    title: (s) => 'Question ' + s.questionNumber + (s.step ? ', discussion' : ''),
    label: 'Reveal now',
    secondary: true, // the answer normally shows by itself
    event: 'host:reveal',
    hint: (s) => {
      return (
        'Waiting for ' +
        stillOpen(s).join(' and ') +
        '. The answer shows by itself once both teams lock in' +
        (s.deadline ? ' or time runs out.' : '.')
      );
    }
  },
  think: {
    title: (s) => 'Question ' + s.questionNumber + ', first picks',
    label: 'Start discussion',
    secondary: true, // it normally starts by itself
    event: 'host:startDiscussion',
    hint: () =>
      'Everyone is picking alone. The discussion starts by itself once all have picked or time runs out.'
  },
  reveal: {
    title: (s) => 'Question ' + s.questionNumber + ', answer',
    label: 'Next question',
    event: 'host:next',
    hint: () => 'Read out the explanation, then move on.'
  },
  gameover: {
    title: () => 'Match over',
    label: 'Play again (same teams)',
    event: 'host:start',
    hint: () => 'Play again with the same teams, or start a new match and draw new ones.'
  }
};

const stepOf = (s) => STEPS[s.step === 'think' ? 'think' : s.phase];

function renderStep(s) {
  const step = stepOf(s);
  const ready = !step.ready || step.ready(s);
  setText('phaseTitle', step.title(s));
  setText('phaseHint', step.hint(s));
  setText('mainBtn', step.label);
  $('mainBtn').className = step.secondary ? 'small-btn' : 'primary';
  $('mainBtn').setAttribute('aria-disabled', String(!ready));
  // This step can end by itself, and its button must not take the focus with it.
  if (s.step !== 'think' && document.activeElement === $('revealBtn')) $('mainBtn').focus();
  show('revealBtn', s.step === 'think');
  show('redrawBtn', s.phase === 'ready');
  show('newTeamsBtn', s.phase === 'gameover');
}

$('mainBtn').onclick = () => {
  // The answer can reveal itself just as you click "Reveal now": without
  // this pause the click would land on "Next question" and skip a step.
  if (!prev || Date.now() - phaseAt < 700) return;
  if ($('mainBtn').getAttribute('aria-disabled') === 'true') return;
  if (prev.step === 'think') socket.emit(stepOf(prev).event, { question: prev.questionNumber });
  else if (prev.phase === 'question' && stillOpen(prev).length) ask('mainBtn');
  else socket.emit(stepOf(prev).event);
};
$('mainBtn').addEventListener('keydown', (e) => {
  if (e.repeat) e.preventDefault(); // a held Enter key must not run through the match
});
$('redrawBtn').onclick = () => socket.emit('host:drawTeams');

// ---- Actions that end or erase something ---- always confirmed in place.
const RISKY = {
  mainBtn: {
    text: () => {
      const open = stillOpen(prev);
      return (
        'Reveal the answer now? ' +
        open.join(' and ') +
        (open.length > 1 ? ' haven’t locked in, so they get' : ' hasn’t locked in, so it gets') +
        ' no points.'
      );
    },
    yes: 'Reveal now',
    run: () => socket.emit('host:reveal')
  },
  revealBtn: {
    text: 'Reveal the answer now? The teams haven’t talked or locked in yet, so nobody gets a point.',
    yes: 'Reveal now',
    run: () => socket.emit('host:reveal')
  },
  endBtn: {
    text: 'End the match now? The leading team wins, or it’s a tie if the scores are level. A question still open doesn’t count.',
    yes: 'End match',
    run: () => socket.emit('host:endMatch')
  },
  resetBtn: {
    text: 'Start a new match? Players stay, scores and teams reset, question history is kept.',
    yes: 'Start new match',
    run: () => socket.emit('host:reset')
  },
  histBtn: {
    text: 'Reset the question history of this set? Used questions will be able to appear again.',
    yes: 'Reset history',
    run: () => socket.emit('host:resetHistory')
  },
  closeRoomBtn: {
    text: 'Close this game for everyone? Players will be disconnected, and you’ll get a new game code.',
    yes: 'Close game',
    run: () => {
      socket.emit('host:closeRoom');
      location.reload();
    }
  }
};
RISKY.newTeamsBtn = RISKY.resetBtn;

let asking = null; // id of the button that asked
function closeAsk(refocus) {
  if (!asking) return;
  const from = $(asking);
  const hadFocus = $('ask').contains(document.activeElement);
  asking = null;
  show('ask', false);
  if (hadFocus && !refocus) $('mainBtn').focus();
  if (refocus && !from.disabled && from.getClientRects().length) from.focus();
}
function ask(id) {
  if (asking === id) return closeAsk(true);
  const { text, yes } = RISKY[id];
  asking = id;
  setText('askText', typeof text === 'function' ? text() : text);
  setText('askYes', yes);
  $(id).closest('.actions').after($('ask'));
  show('ask', true);
  $('ask').scrollIntoView({ block: 'nearest' });
  $('askNo').focus();
}
Object.keys(RISKY)
  .filter((id) => id !== 'mainBtn') // it asks only while a team is still talking
  .forEach((id) => ($(id).onclick = () => ask(id)));
$('askNo').onclick = () => closeAsk(true);
$('askYes').onclick = () => {
  const { run } = RISKY[asking];
  closeAsk(true);
  run();
};
$('ask').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeAsk(true);
});

// ---- Rendering ----
socket.on('state', render);

let errorTimer = null;
socket.on('hostError', ({ reason }) => {
  if (pwPending) {
    pwMessage(reason || 'Could not change the password.', true);
    return;
  }
  setText('hostError', reason || 'Something went wrong.');
  clearTimeout(errorTimer);
  errorTimer = setTimeout(() => setText('hostError', ''), 6000);
});

function render(s) {
  const newQuestion = !prev || prev.phase !== s.phase || prev.questionNumber !== s.questionNumber;
  const phaseChanged = newQuestion || prev.step !== s.step;
  const over = s.phase === 'gameover';
  const revealed = s.phase === 'reveal' && !!s.lastReveal;
  if (phaseChanged) {
    phaseAt = Date.now();
    // What was being confirmed may no longer make sense.
    if (['mainBtn', 'revealBtn', 'endBtn', 'resetBtn', 'newTeamsBtn'].includes(asking))
      closeAsk(false);
    if (newQuestion) answerShown = false;
    setText('hostError', '');
  }

  let q = null;
  if (revealed || s.phase === 'question') {
    q = {
      ...s.current,
      revealed,
      votes: s.teamVotes || {},
      results: revealed ? s.lastReveal.results : null
    };
    if (!revealed && !answerShown) q.correct = null;
  }

  renderStep(s);
  teamsUi.renderTeams(s, q);
  show('scoreboard', !over); // the winner block has the names and the score
  $('scoreboard').parentElement.toggleAttribute('data-over', over);
  setText('target', teamsUi.winRule(s));
  updateCountdown(s.phase === 'question' ? s.deadline : null);
  $('siteFoot').toggleAttribute('data-quiet', s.phase === 'question');

  show('qpanel', !!q);
  if (q) renderQuestion(s, q);
  // After the match the last question is in the recap, so its lines go here.
  show('firstBlock', teamsUi.firstLines(s, $('firstLines')).length > 0);
  renderRoster(s);
  renderSettings(s);

  show('winner', over);
  show('recapPanel', over);
  if (over) {
    teamsUi.renderWinner(s, $('winner'), 'h2');
    if (phaseChanged) renderRecap(s, $('recapPanel'));
  }

  announceChanges(s, phaseChanged);
  prev = s;
  if (asking === 'mainBtn') setText('askText', RISKY.mainBtn.text()); // a team may have locked in
}

$('answerBtn').onclick = () => {
  answerShown = !answerShown;
  render(prev);
};

function renderQuestion(s, q) {
  show('answerBtn', !q.revealed);
  setText('answerBtn', answerShown ? 'Hide answer' : 'Show answer');
  setText('qmeta', [q.topic, q.difficulty].filter(Boolean).join(' · '));
  setText('qtext', q.text);
  $('qtext').toggleAttribute('data-done', q.revealed);
  const list = $('qoptions');
  list.classList.toggle('revealed', q.revealed);
  list.replaceChildren(...q.options.map((opt, i) => teamsUi.answer(s, q, opt, i)));
  show('why', q.revealed && !!q.explanation);
  setText('why', q.explanation || '');
  teamsUi.wrapCode($('qpanel'));
}

function renderRoster(s) {
  setText('pcount', String(s.players.length));
  show('noPlayers', !s.players.length);
  const drawn = s.phase !== 'login';
  [
    ['None', (p) => !p.team, !drawn ? 'In the lobby' : 'Not in a team until the next draw'],
    ['A', (p) => p.team === 'A', s.teams.A.name],
    ['B', (p) => p.team === 'B', s.teams.B.name]
  ].forEach(([key, belongs, title]) => {
    const members = s.players.filter(belongs);
    show('roster' + key + 'Wrap', key === 'None' ? members.length > 0 : drawn);
    setText('roster' + key + 'Title', title + ' (' + members.length + ')');
    $('roster' + key).replaceChildren(
      ...members.map((p) => {
        const li = document.createElement('li');
        li.textContent = p.name;
        return li;
      })
    );
  });
}

function renderSettings(s) {
  const midGame = s.phase === 'question' || s.phase === 'reveal';
  const early = s.phase === 'login' || s.phase === 'ready';

  // Question set and difficulty: editable any time, used from the next question.
  const sel = $('stackSelect');
  const ids = s.stacks.map((st) => st.id).join(',');
  if (sel.dataset.ids !== ids) {
    sel.replaceChildren(...s.stacks.map((st) => new Option(st.name, st.id)));
    sel.dataset.ids = ids;
  }
  if (document.activeElement !== sel) sel.value = s.stackId;
  const set = s.stacks.find((st) => st.id === s.stackId);
  setText('stackCount', set ? set.used + ' of ' + set.total + ' used.' : '');
  setText('stackDesc', (set && set.description) || '');
  show('stackNote', midGame);
  [
    ['Medium', 'medium'],
    ['Hard', 'hard'],
    ['Pro', 'pro']
  ].forEach(([key, tier]) => {
    const box = $('tier' + key);
    if (document.activeElement !== box) box.checked = s.difficulty.includes(tier);
    setText('cnt' + key, set && set.tiers ? '(' + set.tiers[tier] + ')' : '');
  });

  // The target is locked while a match is under way.
  $('winInput').disabled = $('winBtn').disabled = !early;
  $('winInput').placeholder = s.winScore;
  setText(
    'winNote',
    'Now: ' + teamsUi.plural(s.winScore, 'point') + (early ? '.' : '. Locked until the next match.')
  );
  $('timerInput').placeholder = s.timerSeconds;
  setText(
    'timerNote',
    'Now: ' +
      (s.timerSeconds ? teamsUi.plural(s.timerSeconds, 'second') : 'off') +
      (midGame ? '. Changes apply from the next question.' : '.')
  );

  $('pickBox').disabled = !early;
  $('pickBox').checked = s.pickFirst;
  setText(
    'pickNote',
    'Everyone picks an answer before the team talks. The team sees how many chose each one, not who.' +
      (early ? '' : ' Locked until the next match.')
  );
  show('pickForm', s.pickFirst);
  $('pickInput').placeholder = s.pickSeconds;
  setText(
    'pickTimeNote',
    'Now: ' +
      teamsUi.plural(s.pickSeconds, 'second') +
      (midGame ? '. Changes apply from the next question.' : '.')
  );

  // The panel itself always looks the same.
  const playing = s.phase === 'question';
  $('lookBox').disabled = playing;
  $('lookBox')
    .querySelectorAll('input')
    .forEach((radio) => (radio.checked = radio.value === (s.nextLook || s.look)));
  setText(
    'lookNote',
    (s.phase === 'reveal' ? 'From the next question. ' : '') +
      'For the players’ pages and the big screen. This panel stays as it is.' +
      (playing ? ' You can change it again once the answer is shown.' : '')
  );

  // Refresh a name only when the server's copy changes, so an unsaved edit in
  // one field survives an update that arrives while you type in the other.
  ['A', 'B'].forEach((t) => {
    if (!prev || prev.teams[t].name !== s.teams[t].name) $('in' + t).value = s.teams[t].name;
  });
  $('reroll').disabled = s.phase === 'question';

  $('endBtn').disabled = !midGame;
  show('resetBtn', s.phase !== 'gameover'); // there it sits beside Play again
  setText('histBtn', 'Reset question history (' + s.usedCount + '/' + s.totalQuestions + ' used)…');
}

function announceChanges(s, phaseChanged) {
  if (!prev) return;
  if (phaseChanged) {
    announce(stepOf(s).title(s) + '. ' + (s.phase === 'gameover' ? resultText(s) : ''));
    return;
  }
  const locked = ['A', 'B'].filter((t) => s.phase === 'question' && s.votes[t] && !prev.votes[t]);
  if (locked.length) announce('Locked in: ' + locked.map((t) => s.teams[t].name).join(', ') + '.');
}
function resultText(s) {
  return s.winner ? 'Winner: ' + s.teams[s.winner].name + '.' : 'It’s a tie.';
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

// ---- Settings ----
$('stackSelect').onchange = (e) => socket.emit('host:setStack', { stackId: e.target.value });

const TIER_BOXES = { tierMedium: 'medium', tierHard: 'hard', tierPro: 'pro' };
Object.keys(TIER_BOXES).forEach((id) => {
  $(id).onchange = () => {
    const tiers = Object.keys(TIER_BOXES).filter((b) => $(b).checked);
    if (tiers.length) {
      socket.emit('host:setDifficulty', { tiers: tiers.map((b) => TIER_BOXES[b]) });
    } else {
      $(id).checked = true; // at least one tier
      announce('At least one difficulty has to stay on.');
    }
  };
});

function numberForm(form, input, note, min, max, send) {
  $(form).onsubmit = (e) => {
    e.preventDefault();
    const n = Number($(input).value);
    const ok = $(input).value.trim() !== '' && Number.isInteger(n) && n >= min && n <= max;
    $(input).setAttribute('aria-invalid', String(!ok));
    if (!ok) {
      setText(note, 'Enter a whole number from ' + min + ' to ' + max + '.');
      $(input).focus();
      return;
    }
    send(n);
    $(input).value = ''; // the note and the placeholder show the new value
  };
}
numberForm('winForm', 'winInput', 'winNote', 1, 20, (score) =>
  socket.emit('host:setWinScore', { score })
);
numberForm('timerForm', 'timerInput', 'timerNote', 0, 600, (seconds) =>
  socket.emit('host:setTimer', { seconds })
);

numberForm('pickForm', 'pickInput', 'pickTimeNote', 20, 120, (seconds) =>
  socket.emit('host:setPickSeconds', { seconds })
);
$('pickBox').onchange = () => socket.emit('host:setPickFirst', { on: $('pickBox').checked });
// One choice of three. Named here: no field has a name before its script is there.
$('lookBox')
  .querySelectorAll('input')
  .forEach((radio) => (radio.name = 'look'));
$('lookBox').onchange = (e) => socket.emit('host:setLook', { look: e.target.value });

$('namesForm').onsubmit = (e) => {
  e.preventDefault();
  ['A', 'B'].forEach((team) => {
    const name = $('in' + team).value;
    if (name.trim()) socket.emit('host:setName', { team, name });
    else if (prev) $('in' + team).value = prev.teams[team].name;
  });
  announce('Team names saved.');
};
$('reroll').onclick = () => socket.emit('host:rerollNames');

function pwMessage(text, bad) {
  pwPending = false;
  $('pwMsg').classList.toggle('bad', !!bad);
  setText('pwMsg', text);
}
$('pwForm').onsubmit = (e) => {
  e.preventDefault();
  const next = $('pwNext').value;
  if (next.length < 8) {
    pwMessage('New password must be at least 8 characters.', true);
    return;
  }
  pwMessage('', false);
  pwPending = true;
  socket.emit('admin:changePassword', { current: $('pwCurrent').value, next });
};
socket.on('passwordChanged', ({ token } = {}) => {
  pwMessage('Password changed.', false);
  $('pwCurrent').value = '';
  $('pwNext').value = '';
  if (token) {
    hostToken = token;
    sessionStorage.setItem('quizHostToken', token);
  }
});
