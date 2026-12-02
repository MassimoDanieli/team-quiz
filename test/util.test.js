'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert');
const { clientIp, safeEqual } = require('../src/util');
const loginThrottle = require('../src/loginThrottle');

const socketWith = (headers, address = '10.0.0.9') => ({ handshake: { headers, address } });

describe('clientIp (login throttling key)', () => {
  test('behind one proxy the client is the last X-Forwarded-For entry', () => {
    // nginx ($proxy_add_x_forwarded_for) and the ALB append the peer they saw.
    const s = socketWith({ 'x-forwarded-for': '1.2.3.4, 198.51.100.7' });
    assert.strictEqual(clientIp(s, true, 1), '198.51.100.7');
  });

  test('a client-sent X-Real-IP does not override what the proxy appended', () => {
    // The ALB passes X-Real-IP through untouched: it must not decide the key.
    const s = socketWith({ 'x-real-ip': '6.6.6.6', 'x-forwarded-for': '7.7.7.7, 198.51.100.7' });
    assert.strictEqual(clientIp(s, true, 1), '198.51.100.7');
  });

  test('with a CDN in front, hops=2 skips the CDN edge address', () => {
    const s = socketWith({ 'x-forwarded-for': '5.5.5.5, 198.51.100.7, 172.70.1.1' });
    assert.strictEqual(clientIp(s, true, 2), '198.51.100.7');
  });

  test('a chain shorter than the hops falls back to its first entry', () => {
    assert.strictEqual(
      clientIp(socketWith({ 'x-forwarded-for': '198.51.100.7' }), true, 3),
      '198.51.100.7'
    );
  });

  test('X-Real-IP is used only when there is no X-Forwarded-For', () => {
    assert.strictEqual(clientIp(socketWith({ 'x-real-ip': '198.51.100.8' }), true), '198.51.100.8');
  });

  test('TRUST_PROXY=false ignores every header', () => {
    const s = socketWith({ 'x-real-ip': '6.6.6.6', 'x-forwarded-for': '7.7.7.7' }, '192.0.2.1');
    assert.strictEqual(clientIp(s, false), '192.0.2.1');
  });

  test('no headers: the socket address', () => {
    assert.strictEqual(clientIp(socketWith({}), true), '10.0.0.9');
  });
});

describe('safeEqual', () => {
  test('matches equal secrets only, whatever their lengths', () => {
    assert.strictEqual(safeEqual('roompass', 'roompass'), true);
    assert.strictEqual(safeEqual('roompass', 'roompas'), false);
    assert.strictEqual(safeEqual('', 'roompass'), false);
    assert.strictEqual(safeEqual('x'.repeat(5000), 'roompass'), false);
  });
});

describe('loginThrottle.create', () => {
  test('separate throttles keep separate counts', () => {
    const tolerant = loginThrottle.create({ maxAttempts: 3 });
    for (let i = 0; i < 3; i++) tolerant.recordFailure('203.0.113.1');
    assert.strictEqual(tolerant.isBlocked('203.0.113.1'), true);
    assert.strictEqual(
      loginThrottle.isBlocked('203.0.113.1'),
      false,
      'the admin login throttle is untouched'
    );
    tolerant.recordSuccess('203.0.113.1');
    assert.strictEqual(tolerant.isBlocked('203.0.113.1'), false);
  });
});
