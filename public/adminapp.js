'use strict';
const socket = io();

let suToken = sessionStorage.getItem('quizSuToken') || '';
let signIn = null; // sent, or waiting for a connection, and not answered yet
let pending = null; // what to say once the server confirms the last change
let asking = null; // { kind: 'reset' | 'remove', username }

const $ = (id) => document.getElementById(id);
const show = (id, on) => ($(id).hidden = !on);
const setText = (id, text) => ($(id).textContent = text);
const announce = (text) => setText('live', text);
const count = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');

// ---- Signing in ----
if (!suToken) show('superLogin', true);
fetch('/config')
  .then((r) => r.json())
  .then((c) => show('superOff', c.superEnabled === false))
  .catch(() => {});

socket.on('connect', () => {
  if (!$('conn').hidden) {
    show('conn', false);
    announce('Connected again.');
  }
  if (signIn) {
    setText('suLoginError', ''); // it may say that the server can't be reached
    socket.emit('super:login', signIn);
  } else if (suToken) socket.emit('super:resume', { token: suToken });
});

socket.on('connect_error', () => {
  if (signIn) setText('suLoginError', 'Can’t reach the server yet. Still trying…');
});

// Holds a sign-in until the server has answered it.
function setSignIn(details) {
  signIn = details;
  showConnecting('suLoginBtn', !!details);
}

socket.on('disconnect', () => {
  if ($('superApp').hidden) return;
  show('conn', true);
  announce('Connection lost. Reconnecting.');
});

socket.on('superAuthOk', ({ token } = {}) => {
  setSignIn(null);
  if (token) {
    suToken = token;
    sessionStorage.setItem('quizSuToken', token);
  }
  $('suPw').value = '';
  show('superLogin', false);
  show('superApp', true);
  show('suSignOutBtn', true);
});

function forgetSession() {
  suToken = '';
  sessionStorage.removeItem('quizSuToken');
}

socket.on('superAuthError', ({ reason }) => {
  setSignIn(null);
  forgetSession();
  show('superApp', false);
  show('suSignOutBtn', false);
  show('conn', false);
  show('superLogin', true);
  setText('suLoginError', reason || 'Sign-in failed');
});

$('suLoginForm').onsubmit = (e) => {
  e.preventDefault();
  if (signIn) return;
  const username = $('suUser').value.trim();
  const password = $('suPw').value;
  if (!username || !password) {
    setText('suLoginError', 'Enter username and password.');
    $(username ? 'suPw' : 'suUser').focus();
    return;
  }
  setText('suLoginError', '');
  setSignIn({ username, password });
  announce('Connecting…');
  // Without a connection yet, the 'connect' handler sends it.
  if (socket.connected) socket.emit('super:login', signIn);
};

$('suSignOutBtn').onclick = () => {
  socket.emit('super:logout');
  forgetSession();
  location.reload();
};

// ---- Changes ---- the server answers with superError (if any), then superState.
function send(event, data, done) {
  pending = done;
  show('adminMsg', false);
  setText('createMsg', '');
  socket.emit(event, data);
}

socket.on('superError', ({ reason }) => {
  const box = pending && pending.box;
  pending = null;
  setText(box || 'createMsg', reason || 'Something went wrong');
});

$('createForm').onsubmit = (e) => {
  e.preventDefault();
  const username = $('newUser').value.trim();
  const password = $('newPw').value;
  if (password.length < 8) {
    setText('createMsg', 'Password must be at least 8 characters.');
    $('newPw').focus();
    return;
  }
  send(
    'super:createAdmin',
    { username, password },
    {
      text: 'Admin "' + username + '" created.',
      after: () => {
        $('createForm').reset();
        $('newUser').focus();
      }
    }
  );
};

// ---- Reset password and remove ---- asked inline, below the list.
function ask(kind, username) {
  asking = { kind, username };
  show('adminMsg', false);
  const reset = kind === 'reset';
  setText(
    'askText',
    reset
      ? 'New password for "' + username + '"'
      : 'Remove admin "' + username + '"? Any game they are running will be closed.'
  );
  setText('askYes', reset ? 'Reset password' : 'Remove');
  setText('askError', '');
  $('askPw').value = '';
  show('askPwWrap', reset);
  show('ask', true);
  $('ask').scrollIntoView({ block: 'nearest' });
  $(reset ? 'askPw' : 'askNo').focus();
}

function closeAsk() {
  if (!asking) return;
  const { kind, username } = asking;
  asking = null;
  $('askPw').value = '';
  show('ask', false);
  // Back to the button that asked, or the heading if its row is gone.
  const from = [...document.querySelectorAll('[data-' + kind + ']')].find(
    (b) => b.dataset[kind] === username
  );
  (from || $('adminsTitle')).focus();
}

$('askNo').onclick = closeAsk;
$('ask').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeAsk();
});
$('ask').onsubmit = (e) => {
  e.preventDefault();
  const { kind, username } = asking;
  if (kind === 'remove') {
    send(
      'super:removeAdmin',
      { username },
      { text: 'Admin "' + username + '" removed.', box: 'askError', after: closeAsk }
    );
    return;
  }
  const password = $('askPw').value;
  if (password.length < 8) {
    setText('askError', 'Password must be at least 8 characters.');
    $('askPw').focus();
    return;
  }
  send(
    'super:resetPassword',
    { username, password },
    { text: 'Password reset for "' + username + '".', box: 'askError', after: closeAsk }
  );
};

// ---- Lists ---- built with textContent: names come from people.
function table(heads, rows) {
  const t = document.createElement('table');
  const head = t.createTHead().insertRow();
  heads.forEach((h) => {
    const th = document.createElement('th');
    th.scope = 'col';
    if (h) th.textContent = h;
    else th.innerHTML = '<span class="sr">Actions</span>';
    head.append(th);
  });
  const body = t.createTBody();
  rows.forEach((cells) => {
    const tr = body.insertRow();
    cells.forEach((c, i) => {
      const cell = document.createElement(i ? 'td' : 'th');
      if (!i) cell.scope = 'row';
      cell.append(c);
      tr.append(cell);
    });
  });
  // Explicit roles, because phones lay the rows out as a grid.
  t.setAttribute('role', 'table');
  t.querySelectorAll('thead, tbody').forEach((e) => e.setAttribute('role', 'rowgroup'));
  t.querySelectorAll('tr').forEach((e) => e.setAttribute('role', 'row'));
  t.querySelectorAll('thead th').forEach((e) => e.setAttribute('role', 'columnheader'));
  t.querySelectorAll('tbody th').forEach((e) => e.setAttribute('role', 'rowheader'));
  t.querySelectorAll('td').forEach((e) => e.setAttribute('role', 'cell'));
  return t;
}

function rowButtons(username) {
  const div = document.createElement('div');
  div.className = 'actions';
  [
    ['reset', 'Reset password'],
    ['remove', 'Remove']
  ].forEach(([kind, label]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = kind === 'remove' ? 'small-btn risk' : 'small-btn';
    b.dataset[kind] = username;
    b.textContent = label + '…';
    b.setAttribute('aria-label', label + (kind === 'reset' ? ' for ' : ' ') + username);
    b.onclick = () => ask(kind, username);
    div.append(b);
  });
  return div;
}

socket.on('superState', ({ admins, rooms }) => {
  setText('statBadge', count(admins.length, 'admin') + ' · ' + count(rooms.length, 'game'));

  $('adminList').replaceChildren(
    admins.length
      ? table(
          ['Username', 'Created', 'Active game', ''],
          admins.map((a) => [
            a.username,
            a.createdAt ? new Date(a.createdAt).toLocaleDateString() : '—',
            a.activeRoom || '—',
            rowButtons(a.username)
          ])
        )
      : 'No admins yet. Create one above so someone can host.'
  );
  $('roomList').replaceChildren(
    rooms.length
      ? table(
          ['Code', 'Host', 'Phase', 'Players'],
          rooms.map((r) => [r.code, r.hostAdmin || '—', r.phase, String(r.players)])
        )
      : 'None right now.'
  );

  if (!pending) return;
  const { text, after } = pending;
  pending = null;
  after();
  setText('adminMsg', text);
  show('adminMsg', true);
  announce(text);
});
