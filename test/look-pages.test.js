'use strict';
// The look on the real pages of a real game: changed by the host, for late joiners, after
// a refresh and on a slow network. The game is never seen in the wrong look, not for one
// frame, and only the fonts in use are downloaded. In Chrome. SKIPPED where it is missing.

const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { io } = require('socket.io-client');
const { skip, until, start } = require('./helpers/chrome');

// Runs in the page before anything else: notes what each frame shows.
/* global window, document, requestAnimationFrame */
function record() {
  window.frames16 = [];
  const look = () => {
    requestAnimationFrame(look);
    const seen = (id) => !!document.getElementById(id)?.getClientRects().length;
    const game = seen('gameScreen') || seen('displayScreen');
    if (!game && !seen('loginScreen') && !seen('joinScreen')) return;
    const name = document.documentElement.dataset.look || 'primer';
    const last = window.frames16[window.frames16.length - 1];
    const now = (game ? 'game ' : 'form ') + name;
    if (last !== now) window.frames16.push(now);
  };
  look();
}

for (const pickFirst of [false, true])
  describe(`the look on the real pages, first picks ${pickFirst ? 'on' : 'off'}`, { skip }, () => {
    let browser, run, send, url, host, tom, code;
    let fonts = []; // asked for by the page
    let held = null; // requests kept waiting, as on a slow network
    const socks = [];
    const release = () => {
      const list = held;
      held = null;
      return Promise.all(list.map((requestId) => send('Fetch.continueRequest', { requestId })));
    };

    before(async () => {
      browser = await start((m) => {
        if (m.method === 'Network.requestWillBeSent') {
          const font = m.params.request.url.match(/fonts\/(\w+)-/);
          if (font) fonts.push(font[1]);
        }
        if (m.method !== 'Fetch.requestPaused') return;
        const { requestId } = m.params;
        if (held) held.push(requestId);
        else send('Fetch.continueRequest', { requestId }).catch(() => {});
      });
      ({ run, send, url } = browser);
      await send('Network.enable');
      await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${record})()` });
      await send('Fetch.enable', { patterns: [{ urlPattern: '*/fonts/*' }] });
      await send('Emulation.setDeviceMetricsOverride', {
        width: 1280,
        height: 720,
        deviceScaleFactor: 1,
        mobile: false
      });
      host = connect('admin:login', { username: 'host', password: 'hostpass1' });
      await until(() => host.state && host.code, 'the host');
      code = host.code;
    });
    after(async () => {
      socks.forEach((s) => s.close());
      if (browser) await browser.stop();
    });

    function connect(event, data) {
      const s = io(url, { forceNew: true, transports: ['websocket'] });
      socks.push(s);
      s.on('state', (state) => (s.state = state));
      s.on('adminAuthOk', (d) => (s.code = d.code));
      s.on('hostError', (d) => (s.error = d.reason));
      s.emit(event, data);
      return s;
    }
    // A new game in the lobby, in Maths primer, with an empty browser.
    beforeEach(async () => {
      if (held) await release();
      await open('guide.html');
      await run('sessionStorage.clear(); localStorage.clear(); true');
      await send('Network.clearBrowserCache');
      // The server ignores a connection that sends more than 25 messages in a second.
      await new Promise((r) => setTimeout(r, 500));
      if (host.state.phase !== 'login') host.emit('host:reset');
      if (host.state.look !== 'primer') host.emit('host:setLook', { look: 'primer' });
      if (host.state.pickFirst !== pickFirst) host.emit('host:setPickFirst', { on: pickFirst });
      if (!tom) tom = connect('player:join', { playerId: 'tom', name: 'Tom', code });
      const ready = () =>
        host.state.phase === 'login' &&
        host.state.look === 'primer' &&
        host.state.pickFirst === pickFirst &&
        host.state.players.some((p) => p.name === 'Tom');
      await until(ready, 'a new game');
      fonts = [];
    });

    async function open(page) {
      await run('window.leaving = true');
      await send('Page.navigate', { url: `${url}/${page}` });
      await until(() => run(`!window.leaving && document.readyState === 'complete'`), page);
    }
    async function reload() {
      await run('window.leaving = true');
      await send('Page.reload');
      await until(() => run(`!window.leaving && document.readyState === 'complete'`), 'reload');
    }
    const look = () => run(`document.documentElement.dataset.look || 'primer'`);
    const frames = () =>
      run(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
        .then(() => window.frames16)`);
    const shown = (id) => run(`!!document.getElementById('${id}').getClientRects().length`);
    const setLook = async (name) => {
      host.emit('host:setLook', { look: name });
      await until(() => host.state.look === name, 'the server has it');
    };
    // While an answer is shown: it waits for the next question.
    const setNextLook = async (name) => {
      host.emit('host:setLook', { look: name });
      await until(() => host.state.nextLook === name, 'the server has it');
    };
    const nextQuestion = async () => {
      const { questionNumber } = host.state;
      host.emit('host:next');
      await until(() => host.state.questionNumber > questionNumber, 'the next question');
    };
    async function join() {
      await open('?room=' + code);
      await run(`document.getElementById('nameInput').value = 'Giulia';
        document.getElementById('joinForm').requestSubmit()`);
    }
    // On to a phase of the first question.
    async function play(to) {
      const drawn = () => host.state.players.length > 1 && host.state.players.every((p) => p.team);
      await until(() => host.state.players.length === 2, 'two players');
      host.emit('host:drawTeams');
      await until(drawn, 'teams');
      host.emit('host:start');
      await until(() => host.state.phase === 'question', 'a question');
      if (to === 'reveal') {
        host.emit('host:reveal');
        await until(() => host.state.phase === 'reveal', 'the answer');
      }
    }
    const fits = () =>
      run(`scrollY === 0 && $('result').getBoundingClientRect().bottom <= innerHeight &&
        document.querySelector('.answer').getBoundingClientRect().top >= 0`);

    for (const [name, font] of [
      ['road-sign', 'overpass'],
      ['plain', 'inter']
    ]) {
      test(`${name}: a late joiner sees the game in it from the first frame`, async () => {
        await setLook(name);
        await join();
        await until(() => shown('gameScreen'), 'in the game');
        await until(() => run(`document.fonts.status === 'loaded'`), 'fonts');
        const seen = await frames();
        assert.deepStrictEqual(
          seen.filter((f) => f.startsWith('game')),
          ['game ' + name]
        );
        assert.strictEqual(seen[0], 'form primer');
        // The form's own font, and that of the look. Not the third one.
        assert.deepStrictEqual([...new Set(fonts)].sort(), ['andika', font].sort());
        assert.strictEqual(
          await run(`document.querySelector('meta[name=theme-color]').content`),
          {
            'road-sign': '#14472f',
            plain: '#fff'
          }[name]
        );
      });

      test(`${name}: a refresh keeps it, from the first frame`, async () => {
        await setLook(name);
        await join();
        await until(() => shown('gameScreen'), 'in the game');
        await play('reveal');
        fonts = [];
        await reload();
        await until(() => shown('result'), 'back at the answer');
        const seen = await frames();
        assert.ok(seen.length && seen.every((f) => f.endsWith(' ' + name)), String(seen));
        await until(fits, 'the answer and its explanation are on screen');
        assert.ok(!fonts.includes(font === 'inter' ? 'overpass' : 'inter'), String(fonts));
      });

      test(`${name}: chosen while the answer is on screen, it comes with the next question`, async () => {
        await join();
        await until(() => shown('gameScreen'), 'in the game');
        await play('reveal');
        await until(() => shown('result'), 'the answer');
        await run(`document.getElementById('soundToggle').focus(); true`);
        const place = () => run(`[scrollY, $('result').getBoundingClientRect().bottom] + ''`);
        const was = await place();
        await setNextLook(name);
        await until(() => fonts.filter((f) => f === font).length === 2, 'its font comes already');
        await until(() => run(`document.fonts.status === 'loaded'`), 'fonts');
        assert.deepStrictEqual(await frames(), ['form primer', 'game primer'], 'nothing changes');
        assert.strictEqual(await place(), was, 'nothing moves');
        await until(fits, 'everything is on screen');
        assert.strictEqual(await run('document.activeElement.id'), 'soundToggle');

        await nextQuestion();
        await until(() => run(`prev.phase === 'question'`), 'the next question');
        assert.strictEqual(await look(), name);
        // Never the new question in the old look.
        assert.deepStrictEqual(await frames(), ['form primer', 'game primer', 'game ' + name]);
        // After the match it changes at once.
        host.emit('host:endMatch');
        await until(() => run(`prev.phase === 'gameover'`), 'the end');
        await setLook('primer');
        await until(async () => (await look()) === 'primer', 'Maths primer again');
      });

      test(`${name}: on a slow network the form waits for the font`, async () => {
        await setLook(name);
        await open('?room=' + code);
        held = [];
        await run(`document.getElementById('nameInput').value = 'Giulia';
          document.getElementById('joinForm').requestSubmit()`);
        await until(() => held.length === 2, 'both weights are on their way');
        await until(() => host.state.players.length === 2, 'the server let us in');
        assert.strictEqual(await shown('gameScreen'), false);
        assert.strictEqual(
          await run(`document.getElementById('joinBtn').textContent`),
          'Connecting…'
        );
        await release();
        await until(() => shown('gameScreen'), 'in the game');
        const seen = await frames();
        assert.deepStrictEqual(seen, ['form primer', 'game ' + name]);
      });

      test(`${name}: on a very slow network the game doesn’t wait for long`, async () => {
        await setLook(name);
        await open('?room=' + code);
        held = [];
        const from = Date.now();
        await run(`document.getElementById('nameInput').value = 'Giulia';
          document.getElementById('joinForm').requestSubmit()`);
        await until(() => shown('gameScreen'), 'in the game without the font');
        assert.ok(Date.now() - from < 6000, 'about 3 seconds');
        assert.strictEqual(await look(), name);
        await play('reveal');
        await until(() => shown('result'), 'the answer');
        await until(fits, 'fits in the stand-in font');
        await release();
        await until(() => run(`document.fonts.check('700 16px ${font}')`), 'the font');
        await until(fits, 'fits in its own font');
        assert.deepStrictEqual(await frames(), ['form primer', 'game ' + name]);
      });

      test(`${name}: the big screen, late, changed and refreshed`, async () => {
        await setLook(name);
        await open('spectate.html?room=' + code);
        await until(() => shown('displayScreen'), 'on the big screen');
        const seen = await frames();
        assert.deepStrictEqual(
          seen.filter((f) => f.startsWith('game')),
          ['game ' + name]
        );
        const ada = connect('player:join', { playerId: 'ada', name: 'Ada', code });
        await play('reveal');
        await until(() => shown('why'), 'the answer');
        const whole = () => run('stage.scrollHeight <= stage.clientHeight');
        const other = name === 'plain' ? 'road-sign' : 'plain';
        await setNextLook(other);
        await until(() => run(`prev.nextLook === '${other}'`), 'the page knows');
        assert.strictEqual(await look(), name, 'not yet');
        await nextQuestion();
        await until(async () => (await look()) === other, 'changed');
        host.emit('host:reveal');
        await until(() => shown('why'), 'the next answer');
        await until(whole, 'it fits');
        await reload();
        await until(() => shown('why'), 'back at the answer');
        const again = await frames();
        assert.ok(again.length && again.every((f) => f.endsWith(' ' + other)), String(again));
        await until(whole, 'it fits');
        ada.emit('player:leave');
        await until(() => host.state.players.length === 1, 'Ada left');
      });
    }

    test('never while a question is open', async () => {
      await join();
      await until(() => shown('gameScreen'), 'in the game');
      await play('question');
      host.error = '';
      host.emit('host:setLook', { look: 'plain' });
      await until(() => host.error, 'refused');
      assert.match(host.error, /while a question is open/);
      assert.strictEqual(await look(), 'primer');
      assert.deepStrictEqual([...new Set(fonts)], ['andika']);
    });

    test('leaving brings the form back as it was', async () => {
      await setLook('road-sign');
      await join();
      await until(() => shown('gameScreen'), 'in the game');
      await run(`document.getElementById('leaveBtn').click();
        document.getElementById('leaveYes').click(); true`);
      assert.strictEqual(await shown('loginScreen'), true);
      assert.strictEqual(await look(), 'primer');
      assert.strictEqual(await run(`sessionStorage.getItem('quizLook')`), null);
      await reload();
      assert.deepStrictEqual(await frames(), ['form primer']);
    });

    test('the host panel sets it, and stays as it is, like every other page', async () => {
      await open('host.html');
      await run(`document.getElementById('hostUser').value = 'host';
        document.getElementById('hostPw').value = 'hostpass1';
        document.getElementById('loginForm').requestSubmit()`);
      await until(() => shown('lookBox'), 'signed in');
      const panel = () =>
        run(`(() => { const s = getComputedStyle(document.documentElement);
          return [s.backgroundColor, getComputedStyle(document.body).fontFamily] + ''; })()`);
      const was = await panel();
      const choice = () => run(`document.querySelector('#lookBox :checked').value`);
      assert.strictEqual(await choice(), 'primer');
      for (const [value, label] of [
        ['road-sign', 'Road sign'],
        ['plain', 'Plain']
      ]) {
        const text = await run(`(() => {
          const radio = document.querySelector('#lookBox [value="${value}"]');
          radio.click();
          return radio.closest('label').textContent.trim();
        })()`);
        assert.strictEqual(text, label);
        await until(() => tom.state.look === value, 'the players have it');
        assert.strictEqual(await choice(), value);
        assert.strictEqual(await panel(), was);
      }
      const { nodes } = await send('Accessibility.getFullAXTree');
      const named = (role) => nodes.filter((n) => n.role?.value === role).map((n) => n.name?.value);
      assert.deepStrictEqual(named('radio'), ['Maths primer', 'Road sign', 'Plain']);
      assert.ok(named('group').includes('Look'));

      const ada = connect('player:join', { playerId: 'ada', name: 'Ada', code });
      await play('question');
      await until(() => run(`document.getElementById('lookBox').disabled`), 'not in a question');
      host.emit('host:reveal');
      await until(() => run(`!document.getElementById('lookBox').disabled`), 'after it');
      const note = () => run(`document.getElementById('lookNote').textContent`);
      assert.match(await note(), /^From the next question\./);
      assert.strictEqual(await choice(), 'plain');
      await run(`document.querySelector('#lookBox [value="road-sign"]').click()`);
      await until(() => tom.state.nextLook === 'road-sign', 'the players’ pages know');
      assert.strictEqual(tom.state.look, 'plain');
      assert.strictEqual(await choice(), 'road-sign', 'the choice stays visible');
      await nextQuestion();
      assert.strictEqual(tom.state.look, 'road-sign');
      host.emit('host:endMatch');
      await until(() => host.state.phase === 'gameover', 'the end');
      await until(async () => !/next question/.test(await note()), 'at once again');
      ada.emit('player:leave');
      for (const page of ['guide.html', 'tech.html', 'admin.html']) {
        await open(page);
        assert.strictEqual(await look(), 'primer');
        assert.match(await panel(), /^rgb\(227, 241, 231\),"Quiz Andika"/);
      }
      assert.deepStrictEqual([...new Set(fonts)], ['andika'], 'not even for the previews');
    });
  });

describe('the look of a game with a password', { skip }, () => {
  test('after a refresh the form asks for it, in Maths primer', async () => {
    const browser = await start(() => {}, { SHARED_PASSWORD: 'secret' });
    const { run, send, url } = browser;
    const host = io(url, { transports: ['websocket'] });
    try {
      let code, state;
      host.on('adminAuthOk', (d) => (code = d.code));
      host.on('state', (s) => (state = s));
      host.emit('admin:login', { username: 'host', password: 'hostpass1' });
      await until(() => code && state, 'the host');
      host.emit('host:setLook', { look: 'road-sign' });
      await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${record})()` });
      await send('Page.navigate', { url: `${url}/?room=${code}` });
      const asks = `document.readyState === 'complete' && !!window.gameLook &&
        !!document.getElementById('pwWrap').getClientRects().length`;
      await until(() => run(asks), 'the form');
      await run(`document.getElementById('nameInput').value = 'Giulia';
        document.getElementById('pwInput').value = 'secret';
        document.getElementById('joinForm').requestSubmit()`);
      const inGame = `document.documentElement.dataset.look === 'road-sign' &&
        !!document.getElementById('gameScreen').getClientRects().length`;
      await until(() => run(inGame), 'in the game');
      await run('window.leaving = true');
      await send('Page.reload');
      await until(() => run('!window.leaving && ' + asks), 'the form again');
      assert.deepStrictEqual(await run('window.frames16'), ['form primer']);
    } finally {
      host.close();
      await browser.stop();
    }
  });
});
