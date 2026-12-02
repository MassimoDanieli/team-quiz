'use strict';

const crypto = require('crypto');

// Fisher–Yates shuffle (returns a new array).
function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Best-effort client IP for a Socket.IO connection, used to throttle logins.
//
// Every documented deployment puts a reverse proxy in front (Caddy, nginx, or the
// ALB of the EKS chart), and each proxy APPENDS the address it received the
// request from to X-Forwarded-For. Only the entries added by our own proxies can
// be trusted: anything to their left, and X-Real-IP, may have been sent by the
// client itself. The ALB in particular passes a client's X-Real-IP through
// untouched, so reading it first let anyone pick a new "IP" per attempt and
// never be throttled.
//
// So the client is the entry `hops` places from the right: 1 with one proxy
// (Caddy, nginx, ALB), 2 with a CDN such as Cloudflare in front of the ALB.
// X-Real-IP is only a fallback for a proxy that sets it but not X-Forwarded-For.
// If the app is ever exposed directly (no proxy in front), set TRUST_PROXY=false.
function clientIp(socket, trustProxy = true, hops = 1) {
  const handshake = socket.handshake || {};
  const headers = handshake.headers || {};
  if (trustProxy) {
    const chain = String(headers['x-forwarded-for'] || '')
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    if (chain.length) {
      const fromRight = Math.max(1, Math.floor(Number(hops)) || 1);
      return chain[Math.max(0, chain.length - fromRight)];
    }
    const xri = headers['x-real-ip'];
    if (xri) return String(xri).split(',')[0].trim();
  }
  return handshake.address || 'unknown';
}

// Constant-time comparison of two secrets of any length (hashing first means the
// lengths leak nothing either).
function safeEqual(a, b) {
  const digest = (v) => crypto.createHash('sha256').update(String(v)).digest();
  return crypto.timingSafeEqual(digest(a), digest(b));
}

module.exports = { shuffle, clientIp, safeEqual };
