'use strict';

// Per-IP throttle for authentication attempts.
//
// Independent from the generic per-socket message rate limiter in
// socketHandlers.js: that one caps message *volume* on a single connection.
// This one caps failed attempts from a source IP across any number of
// connections — the thing that actually matters for credential stuffing /
// brute force.
//
// The module itself is the throttle for admin and super-admin logins (8
// failures in 5 minutes block the IP for 10). create() makes independent ones:
// the room password has its own, more tolerant one, because a whole class
// usually shares one public IP and a few mistyped room passwords must never
// lock the host out of their own login.

const SWEEP_INTERVAL_MS = 15 * 60 * 1000;

function create({ windowMs = 5 * 60 * 1000, maxAttempts = 8, blockMs = 10 * 60 * 1000 } = {}) {
  const state = new Map(); // ip -> { count, windowStart, blockedUntil }

  function isBlocked(ip) {
    const s = state.get(ip);
    return !!(s && s.blockedUntil && Date.now() < s.blockedUntil);
  }

  function recordFailure(ip) {
    const now = Date.now();
    let s = state.get(ip);
    if (!s || now - s.windowStart > windowMs) {
      s = { count: 0, windowStart: now, blockedUntil: 0 };
    }
    s.count++;
    if (s.count >= maxAttempts) {
      s.blockedUntil = now + blockMs;
    }
    state.set(ip, s);
  }

  // A successful attempt clears the counter — genuine users who mistype a
  // password a couple of times aren't punished once they get it right.
  function recordSuccess(ip) {
    state.delete(ip);
  }

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [ip, s] of state) {
      const windowStale = now - s.windowStart > windowMs;
      const notBlocked = !s.blockedUntil || now > s.blockedUntil;
      if (windowStale && notBlocked) state.delete(ip);
    }
  }, SWEEP_INTERVAL_MS);
  sweep.unref();

  return { isBlocked, recordFailure, recordSuccess, _state: state };
}

module.exports = { ...create(), create };
