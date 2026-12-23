'use strict';
// A real game with first picks, on the real pages: the player's by keyboard, with a
// refresh in every step, and the host's by its own buttons. SKIPPED without Chrome.

const { test, describe, before, after, afterEach } = require('node:test');
const assert = require('node:assert');
const { io } = require('socket.io-client');
const { skip, until, start } = require('./helpers/chrome');

const KEYS = ['A', 'B', 'C', 'D'];

describe('first picks, played', { skip }, () => {
  let browser, run, send, url, host, state, code;
  let mates = [];
  before(async () => {
    browser = await start();
    ({ run, send, url } = browser);
  });
  after(() => browser && browser.stop());
  function endGame() {
    if (host) host.emit('host:closeRoom');
    [host, ...mates.map((m) => m.sock)].forEach((s) => s && setTimeout(() => s.close(), 100));
    host = null;
    mates = [];
  }
  afterEach(endGame);

  const socket = () => io(url, { transports: ['websocket'], forceNew: true });
  const text = (id) => run(`document.getElementById('${id}').textContent`);
  const shown = (id) => run(`!!document.getElementById('${id}').getClientRects().length`);
  const focused = () => run(`document.activeElement.id || document.activeElement.value || ''`);
  async function key(name, keyCode, typed) {
    for (const type of ['keyDown', 'keyUp'])
      await send('Input.dispatchKeyEvent', {
        type,
        key: name,
        code: name === ' ' ? 'Space' : name,
        windowsVirtualKeyCode: keyCode,
        ...(typed && type === 'keyDown' ? { text: typed } : {})
      });
  }
  const enter = () => key('Enter', 13, '\r');
  async function load(page) {
    await run('window.leaving = true');
    await send('Page.navigate', { url: `${url}/${page}` });
    await until(
      () => run(`!window.leaving && document.readyState === 'complete' && socket.connected`),
      page
    );
  }
  async function refresh() {
    await run('window.leaving = true');
    await send('Page.reload');
    await until(
      () => run(`!window.leaving && document.readyState === 'complete' && !!prev && joined`),
      'back after a refresh'
    );
  }
  const listen = () =>
    run(`window.said = []; new MutationObserver(() => {
      const t = document.getElementById('live').textContent; if (t) said.push(t);
    }).observe(document.getElementById('live'), { childList: true, characterData: true, subtree: true })`);
  const said = async () => {
    await new Promise((r) => setTimeout(r, 300));
    return (await run('said.splice(0)')).join(' | ');
  };

  // Giulia on the page and `n` others; teams are drawn until hers has `size`.
  async function game(n, size, begin = true) {
    state = null;
    code = null;
    host = socket();
    host.on('adminAuthOk', (m) => (code = m.code));
    host.on('state', (s) => (state = s));
    host.emit('admin:login', { username: 'host', password: 'hostpass1' });
    await until(() => code, 'the host');
    host.emit('host:setPickFirst', { on: true });
    await send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false
    });
    await load('index.html');
    await run('sessionStorage.clear(); localStorage.clear()');
    await load('index.html?room=' + code);
    await run(`document.getElementById('nameInput').value = 'Giulia';
      document.getElementById('joinForm').requestSubmit()`);
    for (let i = 0; i < n; i++) {
      const m = { sock: socket(), id: null, state: null };
      m.sock.on('joined', (p) => (m.id = p.publicId));
      m.sock.on('state', (s) => (m.state = s));
      m.sock.emit('player:join', { playerId: 'mate-' + i, name: 'Mate ' + i, code });
      mates.push(m);
    }
    await until(() => state && state.players.length === n + 1, 'everyone in');
    const team = (id) => state.players.find((p) => p.id === id).team;
    const me = state.players.find((p) => p.name === 'Giulia').id;
    const mine = () => state.players.filter((p) => p.team === team(me)).length;
    for (let i = 0; i < 60; i++) {
      host.emit('host:drawTeams');
      await new Promise((r) => setTimeout(r, 30));
      if (state.phase === 'ready' && mine() === size) break;
    }
    assert.strictEqual(mine(), size, 'the team has the right size');
    await until(() => shown('rulePick'), 'the rule in the lobby');
    await listen();
    if (begin) {
      host.emit('host:start');
      await until(() => shown('qpanel'), 'the question');
    }
    const others = mates.filter((m) => team(m.id) === team(me));
    return { others, rivals: mates.filter((m) => !others.includes(m)), mine: team(me) };
  }
  const pickAll = (list, answer) =>
    list.forEach((m) => m.sock.emit('player:pick', { answer, question: state.questionNumber }));

  test('by keyboard, with a refresh in every step', async () => {
    const { others, rivals, mine } = await game(8, 5);
    const { correct } = state.current;
    assert.match(await said(), /(^|\. |\| )Question 1\. .* Pick your own answer first\.$/);
    assert.strictEqual(await text('lockBtn'), 'Pick an answer');
    assert.match(await text('actHint'), /^Pick on your own first\. Your team sees how many/);

    // Moving through the answers sends nothing.
    await run(`document.querySelector('.answer input').focus()`);
    await key(' ', 32, ' ');
    for (let i = 0; i < 2; i++) await key('ArrowDown', 40);
    assert.strictEqual(await text('lockBtn'), 'Save my pick: C');
    await new Promise((r) => setTimeout(r, 700));
    assert.strictEqual(state.progress[mine].picked, 0);
    await key('Tab', 9);
    assert.strictEqual(await focused(), 'lockBtn');
    await enter();
    await until(async () => (await text('lockBtn')) === 'Pick saved: C', 'saved');
    assert.match(await said(), /^Pick saved: C\.$/);
    assert.match(await text('actHint'), /^Saved\. You can still change it/);
    await until(() => state.progress[mine].picked === 1, 'progress');
    await until(async () => (await text('status' + mine)) === '1 of 5 picked', 'progress on page');

    // The pick is still there after a refresh, and can still change.
    await refresh();
    await listen();
    await until(async () => (await text('lockBtn')) === 'Pick saved: C', 'the pick came back');
    assert.strictEqual(await run(`document.querySelector('.answer :checked').value`), '2');
    await run(`document.querySelectorAll('.answer input')[${correct}].click()`);
    if (correct !== 2) {
      assert.strictEqual(await text('lockBtn'), 'Change my pick to ' + KEYS[correct]);
      await run(`document.getElementById('lockBtn').click()`);
      await until(async () => (await text('lockBtn')).startsWith('Pick saved'), 'changed');
    }
    await said();

    // Everyone has picked: totals, nothing selected, focus not lost.
    await run(`document.querySelectorAll('.answer input')[${correct}].focus()`);
    pickAll(others, (correct + 1) % 4);
    pickAll(rivals, correct);
    await until(() => state.step === 'discuss', 'the discussion');
    await until(async () => (await text('lockBtn')) === 'Choose the team’s answer', 'on the page');
    const by = [0, 0, 0, 0];
    by[correct] = 1;
    by[(correct + 1) % 4] = 4;
    const counts = by.map((n) => n + (n === 1 ? ' pick' : ' picks'));
    const beside = () => run(`[...document.querySelectorAll('.count')].map((e) => e.textContent)`);
    assert.deepStrictEqual(await beside(), counts);
    assert.strictEqual(await run(`document.querySelectorAll('.answer :checked').length`), 0);
    assert.strictEqual(await focused(), 'qtext');
    assert.strictEqual(
      await said(),
      'First picks: ' +
        by.map((n, i) => KEYS[i] + ' ' + n).join(', ') +
        '. Now talk it over with your team.'
    );
    const { nodes } = await send('Accessibility.getFullAXTree');
    const names = nodes.filter((n) => !n.ignored && n.role?.value === 'radio');
    assert.strictEqual(names.length, 4);
    names.forEach((n, i) => assert.ok(n.name.value.endsWith(counts[i]), n.name.value));

    await refresh();
    assert.deepStrictEqual(await beside(), counts, 'the totals are still there');
    await listen();

    // The team's answer, as ever.
    await run(`document.querySelectorAll('.answer input')[${correct}].focus()`);
    await key(' ', 32, ' ');
    await key('Tab', 9);
    assert.strictEqual(await focused(), 'lockBtn');
    await enter();
    await until(() => state.votes[mine], 'locked');
    rivals[0].sock.emit('team:vote', { answer: (correct + 1) % 4, question: 1 });
    await until(() => shown('firstLine'), 'the line');
    const line = '1 of 5 picked the right answer first. After talking, the team got it right.';
    assert.strictEqual(await text('firstLong'), line);
    assert.ok((await said()).includes(line), 'read out');
    const other = mine === 'A' ? 'B' : 'A';
    assert.strictEqual(await text('first' + other), 'All 4 picked the right answer first.');
    assert.strictEqual(await text('first' + mine), '');
    await refresh();
    assert.strictEqual(await text('firstLong'), line);
  });

  test('in wide windows the topic line starts with the step', async () => {
    const { others, rivals } = await game(5, 3);
    const { topic, difficulty } = state.current;
    const rest = [topic, difficulty, 'question 1'].filter(Boolean).join(' · ');
    const lineIs = (line) => until(async () => (await text('qmeta')) === line, line);
    const only = async (id, other) =>
      assert.deepStrictEqual([await shown(id), await shown(other)], [true, false]);
    const width = (w) =>
      send('Emulation.setDeviceMetricsOverride', {
        width: w,
        height: 720,
        deviceScaleFactor: 1,
        mobile: false
      });
    for (const [step, next] of [
      ['First picks', () => host.emit('host:startDiscussion', { question: 1 })],
      ['Team answer', () => host.emit('host:reveal')]
    ]) {
      await lineIs(step + ' · ' + rest);
      await only('qmeta', 'stepLine');
      await width(1099); // the line of the step itself takes its place
      await only('stepLine', 'qmeta');
      await width(1280);
      if (step === 'First picks') pickAll([...others, ...rivals].slice(0, 2), 1);
      next();
    }
    await lineIs(rest); // the reveal is not a step
  });

  test('selected but not saved when the time is up: not counted, and it says so', async () => {
    const { mine } = await game(5, 3);
    assert.match(await text('actHint'), /only 3 of you, your team may guess/);
    await run(`document.querySelectorAll('.answer input')[1].click()`);
    host.emit('host:startDiscussion', { question: 1 });
    await until(async () => /^The step ended before/.test(await text('actHint')), 'the notice');
    assert.match(await said(), /The step ended before your last pick was saved\./);
    assert.strictEqual(await text('stepLine'), 'First picks: none');
    assert.strictEqual(state.votes[mine], false);
    assert.strictEqual(await run(`document.querySelectorAll('.count').length`), 0);
  });

  test('the last one to save ends the step, and that pick counts', async () => {
    const { others, rivals } = await game(5, 3);
    pickAll([...others, ...rivals], 2);
    await until(() => state.progress.A.picked + state.progress.B.picked === 5, 'the others');
    await run(`document.querySelectorAll('.answer input')[2].click()`);
    await run(`document.getElementById('lockBtn').click()`);
    await until(async () => (await text('stepLine')) === 'First picks: A 0, B 0, C 3, D 0', 'on');
    assert.match(await text('actHint'), /^Talk it over\. Then one of you locks in/);
    assert.doesNotMatch(await said(), /before your last pick/);
  });

  test('a team of two is told that the other will know; one pick is not shown', async () => {
    const { others } = await game(3, 2);
    assert.match(await text('actHint'), /only 2 of you, your teammate will know/);
    pickAll(others, 1);
    await new Promise((r) => setTimeout(r, 100));
    host.emit('host:startDiscussion', { question: 1 });
    await until(async () => /^Only one person picked/.test(await text('actHint')), 'the notice');
    assert.strictEqual(await text('stepLine'), 'First picks: only one, so not shown');
  });

  test('alone in the team: time to think, and then the answer', async () => {
    const { rivals } = await game(2, 1);
    assert.match(await text('actHint'), /^You’re on your own in this team/);
    assert.strictEqual(await shown('lockBtn'), false);
    assert.strictEqual(await run(`document.querySelectorAll('.answer input').length`), 0);
    pickAll(rivals, 0);
    await until(() => shown('lockBtn'), 'the answers open');
    assert.match(await text('actHint'), /^Choose your answer and lock it in/);
    host.emit('host:reveal');
    await until(() => shown('verdict'), 'the reveal');
    assert.strictEqual(await shown('firstLine'), false);
  });

  // ---- Leaving, and who comes next in the same tab ----
  const click = (id) => run(`document.getElementById('${id}').click()`);
  const offline = async () => {
    await run('void socket.disconnect()');
    await until(() => state.players.every((p) => p.name !== 'Giulia'), 'offline');
  };
  async function save(answer) {
    await run(`document.querySelectorAll('.answer input')[${answer}].click()`);
    await click('lockBtn');
    await until(async () => (await text('lockBtn')).startsWith('Pick saved'), 'saved');
  }

  for (const how of ['the connection returns', 'the page is opened again'])
    test(`leaving while offline: the pick goes as soon as ${how}`, async () => {
      const { others, rivals } = await game(8, 5);
      await save(0);
      await offline();
      await click('leaveYes');
      if (how === 'the connection returns') {
        // Someone else joins at once: the first player's leaving still goes first.
        await run(`window.sent = [];
          socket.onAnyOutgoing((name) => sent.push(name));
          document.getElementById('codeInput').value = '${code}';
          document.getElementById('nameInput').value = 'Sofia';
          document.getElementById('joinForm').requestSubmit();
          void socket.connect()`);
        await until(() => run('joined && !!prev'), 'the next player');
        const sent = await run('sent');
        assert.strictEqual(sent.at(-1), 'player:join');
        assert.ok(sent.length > 1, 'left first');
      } else await load('index.html');
      pickAll([...others, ...rivals], 1);
      await until(() => others[0].state.step === 'discuss', 'nobody waits for who left');
      assert.deepStrictEqual(others[0].state.counts, { total: 4, by: [0, 4, 0, 0] });
      assert.strictEqual(await run(`sessionStorage.getItem('quizLeaving')`), null);
    });

  test('another name in the same tab doesn’t get the pick of the one before', async () => {
    const { others, rivals } = await game(8, 5);
    await save(0);
    await run(`localStorage.setItem('quizPlayerName', 'Sofia')`);
    await refresh();
    assert.strictEqual(await text('lockBtn'), 'Pick an answer');
    assert.strictEqual(await run(`document.querySelectorAll('.answer :checked').length`), 0);
    pickAll([...others, ...rivals], 1);
    host.emit('host:startDiscussion', { question: 1 });
    await until(() => others[0].state.step === 'discuss', 'talking');
    assert.deepStrictEqual(others[0].state.counts, { total: 4, by: [0, 4, 0, 0] });
  });

  test('leaving clears the page, also what is hidden; a closed game keeps only the name', async () => {
    for (const exit of ['leave', 'close']) {
      const { others, rivals } = await game(8, 5);
      const { correct, options, text: question } = state.current;
      await save(correct);
      pickAll([...others, ...rivals], correct);
      await until(() => shown('lockBtn').then(async () => state.step === 'discuss'), 'talking');
      others[0].sock.emit('team:vote', { answer: correct, question: 1 });
      rivals[0].sock.emit('team:vote', { answer: correct, question: 1 });
      await until(() => shown('firstLine'), 'the reveal');
      host.emit('host:endMatch');
      await until(() => shown('recapPanel'), 'the end');
      const { A, B } = state.teams;
      if (exit === 'leave') await click('leaveYes');
      else host.emit('host:closeRoom');
      await until(() => shown('joinForm'), 'the form');
      await new Promise((r) => setTimeout(r, 300));
      const page = await run(`document.documentElement.outerHTML +
        [...document.querySelectorAll('input')].map((i) => i.value).join()`);
      // Without the ids: "Set" is an answer, and part of id="lobbySet".
      const left = page.replace(/ id="\w+"/g, '');
      for (const word of ['Mate ', A.name, B.name, question, ...options, 'Answered', 'icked the'])
        assert.ok(!left.includes(word), `${exit}: "${word}" is still there`);
      const name = exit === 'leave' ? '' : 'Giulia';
      assert.strictEqual(await run(`document.getElementById('nameInput').value`), name);
      assert.strictEqual(await run(`localStorage.getItem('quizPlayerName') || ''`), name);
      if (exit === 'leave') assert.ok(!left.includes('Giulia'));
      endGame();
    }
    // The page still works for the next game.
    await game(3, 2);
    assert.strictEqual(await run(`document.querySelectorAll('.answer input').length`), 4);
  });

  // ---- What people are told ----
  test('small teams are told when teams are drawn, and the countdown keeps it', async () => {
    const notes = [
      [3, 2, 'With only 2 of you, your teammate will know your pick.'],
      [5, 3, 'With only 3 of you, your team may guess who picked what.'],
      [8, 5, '']
    ];
    for (const [n, size, note] of notes) {
      await game(n, size, false);
      assert.strictEqual(await shown('smallTeam'), !!note, size + ' in the team');
      if (note) assert.strictEqual(await text('smallTeam'), note);
      host.emit('host:start');
      await until(() => shown('qpanel'), 'the question');
      const last10 = (more = '') =>
        run(`render({ ...prev, deadline: Date.now() + 9000 ${more} });
          document.getElementById('warn').getClientRects().length
            ? document.getElementById('warnText').textContent : 'no warning'`);
      assert.strictEqual(await last10(), 'Pick an answer and save it.' + (note && ' ' + note));
      await run(`document.querySelectorAll('.answer input')[1].click()`);
      assert.ok((await last10()).endsWith(note || 'saved.'));
      // Not saved in time: said for as long as nothing is chosen, also in the last seconds.
      const counts = `, step: 'discuss', progress: undefined, counts: { total: 0 }`;
      assert.match(await last10(counts), /^Your last pick wasn’t saved\. Agree on an answer/);
      endGame();
    }
  });

  test('a teammate drops out after both saved: nobody is told they are alone', async () => {
    const { others, mine } = await game(4, 2);
    await save(1);
    pickAll(others, 2);
    await until(() => state.progress[mine].picked === 2, 'both saved');
    others[0].sock.close();
    await until(() => state.progress?.[mine].of === 1, 'gone for good');
    await new Promise((r) => setTimeout(r, 200));
    assert.strictEqual(
      await text('actHint'),
      'Saved. You can still change it until this step ends.'
    );
    assert.strictEqual(await text('status' + mine), '1 of 1 picked');
    assert.doesNotMatch(await text('stepLine'), /Time to think/);
    await run(`document.querySelectorAll('.answer input')[3].click()`);
    await click('lockBtn');
    await until(async () => (await text('lockBtn')) === 'Pick saved: D', 'it can still change');
    host.emit('host:startDiscussion', { question: 1 });
    await until(async () => (await text('lockBtn')) === 'Choose the team’s answer', 'talking');
    assert.strictEqual(await text('stepLine'), 'First picks: A 0, B 0, C 1, D 1');
  });

  test('phones show the question number in every step, on one line', async () => {
    const above = () =>
      run(`[...document.querySelectorAll('#qpanel .meta')].filter((p) => p.getClientRects().length)
        .map((p) => p.innerText).join(' / ')`);
    const number = /(Question |Q)1\b/i;
    for (const [width, height] of [
      [390, 844],
      [320, 640]
    ]) {
      const { others, rivals } = await game(8, 5);
      await send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: false
      });
      await until(() => run(`fitWidth === innerWidth && innerWidth === ${width}`), 'resized');
      const oneLine = () =>
        run(`(() => { const p = document.getElementById('stepLine').closest('p');
          return p.offsetHeight < 1.9 * parseFloat(getComputedStyle(p).fontSize); })()`);
      const check = async (step) => {
        const line = await above();
        assert.match(line, step);
        assert.match(line, number, width + ' px');
        assert.ok(await oneLine(), `${width} px, more than one line: ${line}`);
      };
      await check(/First picks/);
      await save(0);
      pickAll([...others, ...rivals], 1);
      await until(async () => /A 1, B 4, C 0, D 0/.test(await above()), 'talking');
      await check(/First picks: A 1/);
      host.emit('host:reveal');
      await until(() => shown('firstLine'), 'the reveal');
      if (width === 390) assert.match(await above(), number);
      endGame();
    }
  });

  test('only a team is asked to talk it over with the team', async () => {
    const { rivals } = await game(2, 1);
    await said();
    pickAll(rivals, 0);
    await until(() => shown('lockBtn'), 'the answers open');
    assert.strictEqual(await said(), 'Now choose your answer and lock it in.');
    endGame();
    await until(() => shown('joinForm'), 'closed');
    await game(4, 3);
    await click('leaveYes'); // and comes back to watch
    await run(`document.getElementById('codeInput').value = '${code}';
      document.getElementById('nameInput').value = 'Giulia';
      document.getElementById('joinForm').requestSubmit()`);
    await until(async () => (await text('teamHeading')) === 'Watching this match', 'watching');
    await said();
    host.emit('host:startDiscussion', { question: 1 });
    await until(() => state.step === 'discuss', 'talking');
    assert.strictEqual(await said(), 'Now the teams talk it over.');
  });

  test('the host panel: the setting, the skip, and a reveal that asks first', async () => {
    host = null;
    await load('host.html');
    await run(`document.getElementById('hostUser').value = 'host';
      document.getElementById('hostPw').value = 'hostpass1';
      document.getElementById('loginForm').requestSubmit()`);
    await until(() => shown('hostApp'), 'signed in');
    await until(() => run('!!prev'), 'the game');
    code = await text('roomCode');
    assert.strictEqual(await run(`document.getElementById('pickBox').checked`), false, 'off');
    assert.strictEqual(await shown('pickForm'), false);
    for (let i = 0; i < 4; i++) {
      const m = { sock: socket(), state: null };
      m.sock.on('state', (s) => (m.state = s));
      m.sock.emit('player:join', { playerId: 'mate-' + i, name: 'Mate ' + i, code });
      mates.push(m);
    }
    const now = () => mates[0].state || {};
    await until(() => run('prev.players.length === 4'), 'players');
    await click('pickBox');
    await until(() => shown('pickForm'), 'on');
    assert.match(await text('pickTimeNote'), /^Now: 45 seconds/);
    await run(`document.getElementById('pickInput').value = '5';
      document.getElementById('pickForm').requestSubmit()`);
    assert.match(await text('pickTimeNote'), /from 20 to 120/);
    await new Promise((r) => setTimeout(r, 750)); // the panel ignores clicks right after a change
    await click('mainBtn');
    await until(() => now().phase === 'ready', 'teams');
    await until(async () => (await text('mainBtn')) === 'Start game', 'the next button');
    await new Promise((r) => setTimeout(r, 750));
    await click('mainBtn');
    await until(() => now().step === 'think', 'picking');
    await until(async () => (await text('phaseTitle')) === 'Question 1, first picks', 'the title');
    assert.strictEqual(await text('mainBtn'), 'Start discussion');
    assert.strictEqual(await run(`document.getElementById('pickBox').disabled`), true);
    await click('mainBtn');
    assert.strictEqual(now().step, 'think', 'a late click does not skip the step');

    await click('revealBtn');
    assert.ok(await shown('ask'), 'asks first');
    assert.strictEqual(await focused(), 'askNo');
    await click('askNo');
    assert.strictEqual(await focused(), 'revealBtn');
    assert.strictEqual(await text('timeWhat'), 'Pick time');
    await new Promise((r) => setTimeout(r, 750));
    await click('mainBtn');
    await until(() => now().step === 'discuss', 'skipped ahead');
    await until(async () => (await text('mainBtn')) === 'Reveal now', 'as ever');
    assert.strictEqual(await focused(), 'mainBtn', 'focus is not lost with its button');
    assert.strictEqual(await text('timeWhat'), 'Time left');
    await click('mainBtn');
    assert.strictEqual(now().phase, 'question', 'a double click does not reveal');
    // The room goes with its host.
    await run(`void socket.emit('host:closeRoom')`);
  });
});
