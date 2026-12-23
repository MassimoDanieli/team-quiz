'use strict';
// Forms on the big screen, host and admin pages: pressed before the page is ready,
// and on every page when the scripts never load.

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { io } = require('socket.io-client');
const { ROOT, skip, until, start } = require('./helpers/chrome');

test('no form can put its fields in the address', () => {
  const dir = path.join(ROOT, 'public');
  for (const page of fs.readdirSync(dir).filter((f) => f.endsWith('.html'))) {
    const html = fs.readFileSync(path.join(dir, page), 'utf8');
    for (const [form] of html.matchAll(/<form[^>]*>/g)) assert.match(form, /method="post"/, page);
    assert.doesNotMatch(html, /<(input|select|textarea|button)[^>]*\sname=/, page);
  }
});

describe('forms submitted too early, in Chrome', { skip }, () => {
  const SECRET = 'not-a-real-secret';
  let browser, send, run, url, host, code;
  let held = [];
  let noScripts = false;
  let sent = []; // what the browser asked for while the scripts were blocked

  before(async () => {
    browser = await start((m) => {
      if (m.method !== 'Fetch.requestPaused') return;
      const { requestId, resourceType, request } = m.params;
      if (!noScripts) return held.push(requestId);
      if (resourceType === 'Script') {
        send('Fetch.failRequest', { requestId, errorReason: 'ConnectionFailed' }).catch(() => {});
        return;
      }
      sent.push(`${request.method} ${request.url} ${request.postData || ''}`);
      send('Fetch.continueRequest', { requestId }).catch(() => {});
    });
    ({ send, run, url } = browser);
    host = io(url, { transports: ['websocket'] });
    host.on('adminAuthOk', (m) => (code = m.code));
    host.emit('admin:login', { username: 'host', password: 'hostpass1' });
    await until(() => code, 'a game');
  });
  after(async () => {
    if (host) host.close();
    if (browser) await browser.stop();
  });

  async function open(page, urlPattern) {
    noScripts = false;
    await send('Fetch.disable');
    await send('Page.navigate', { url: url + '/healthz' });
    await until(() => run(`location.pathname === '/healthz'`), 'a blank start');
    await run('sessionStorage.clear(); localStorage.clear()');
    held = [];
    noScripts = urlPattern === '*';
    await send('Fetch.enable', { patterns: [{ urlPattern }] });
    await send('Page.navigate', { url: url + page });
  }
  const press = (values, button) =>
    run(`(() => {
      window.samePage = true;
      for (const [id, v] of Object.entries(${JSON.stringify(values)}))
        document.getElementById(id).value = v;
      document.getElementById('${button}').click();
    })()`);
  const text = (id) => run(`document.getElementById('${id}').textContent`);
  const visible = (id) => run(`!!document.getElementById('${id}').getClientRects().length`);

  test('big screen: Show pressed while its script is still loading', async () => {
    await open('/spectate.html', '*/spectateapp.js');
    await until(() => held.length && visible('joinBtn'), 'the form');
    await press({ codeInput: code }, 'joinBtn');
    assert.strictEqual(await text('joinBtn'), 'Connecting…');
    await send('Fetch.disable');
    await until(() => visible('displayScreen'), 'the big screen');
    assert.ok(await run('window.samePage'), 'without a reload');
  });

  const signIns = [
    ['/spectate.html', () => ({ codeInput: code }), 'joinBtn', 'joinError', 'displayScreen'],
    [
      '/host.html',
      () => ({ hostUser: 'host', hostPw: 'hostpass1' }),
      'hostLoginBtn',
      'hostLoginError',
      'hostApp'
    ],
    [
      '/admin.html',
      () => ({ suUser: 'root', suPw: 'rootpass1' }),
      'suLoginBtn',
      'suLoginError',
      'superApp'
    ]
  ];
  for (const [page, values, button, error, done] of signIns) {
    test(page + ': pressed without a connection', async () => {
      await open(page, '*transport=polling*');
      await until(() => held.length && visible(button), 'the form');
      const label = await text(button);
      await press(values(), button);
      assert.strictEqual(await text(button), 'Connecting…');
      assert.strictEqual(await text('live'), 'Connecting…');
      await send('Fetch.failRequest', { requestId: held[0], errorReason: 'ConnectionFailed' });
      await until(async () => /Still trying/.test(await text(error)), 'the message');
      await send('Fetch.disable');
      await until(() => visible(done), 'in, once connected');
      assert.strictEqual(await text(error), '');
      assert.strictEqual(await text(button), label, 'the button is back');
    });
  }

  test('a wrong password still gets its error, and signing in works again', async () => {
    await open('/host.html', '*/nothing');
    await until(() => visible('hostLoginBtn'), 'the form');
    await press({ hostUser: 'host', hostPw: 'wrong-one' }, 'hostLoginBtn');
    await until(async () => /Wrong/.test(await text('hostLoginError')), 'the error');
    assert.strictEqual(await text('hostLoginBtn'), 'Enter');
    await press({ hostPw: 'hostpass1' }, 'hostLoginBtn');
    await until(() => visible('hostApp'), 'signed in');
  });

  for (const page of ['/', '/spectate.html', '/host.html', '/admin.html']) {
    test(page + ': without scripts, nothing typed leaves the page', async () => {
      await open(page, '*');
      await until(() => run(`document.readyState === 'complete' && !!document.forms[0]`), 'forms');
      assert.strictEqual(await run('typeof window.earlyJoin'), 'undefined', 'no script ran');
      // As it is, and then as if someone had named the fields and used GET by mistake.
      for (const mistake of [false, true]) {
        const before = await run('history.length');
        sent = [];
        await run(`(() => {
          window.samePage = true;
          document.querySelectorAll('[hidden]').forEach((el) => (el.hidden = false));
          for (const form of document.forms) {
            if (${mistake}) form.method = 'get';
            for (const el of form.querySelectorAll('input')) {
              if (${mistake}) el.name = el.id || 'x';
              el.type = 'text';
              el.maxLength = 100;
              el.value = '${SECRET}';
            }
            form.querySelector('[type=submit], button:not([type])').click();
          }
        })()`);
        await new Promise((r) => setTimeout(r, 500)); // time for a wrong request to show up
        assert.ok(await run('window.samePage'), 'the page did not reload');
        assert.strictEqual(await run('location.href'), url + page);
        assert.strictEqual(await run('history.length'), before);
        assert.deepStrictEqual(sent, [], 'nothing was requested');
      }
    });
  }
});
