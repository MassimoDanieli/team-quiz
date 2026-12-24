'use strict';

const config = require('./config');
const logger = require('./logger');
const admins = require('./admins');
const sessions = require('./sessions');
const loginThrottle = require('./loginThrottle');
const { MESSAGES, read } = require('./messages');
const { clientIp, safeEqual } = require('./util');

// Wrong room passwords AND wrong room codes (player:join, spectator:join):
// 30 per IP in 5 minutes,
// then 5 minutes off. Separate from, and more tolerant than, the admin login
// throttle — a whole class often shares one public IP.
const roomPasswordThrottle = loginThrottle.create({
  windowMs: 5 * 60 * 1000,
  maxAttempts: Number(process.env.JOIN_MAX_FAILURES) || 30,
  blockMs: 5 * 60 * 1000
});

// Wire Socket.IO events to per-room game engines (Tappa B: named admins + super-admin).
//
// Principals:
//   super  — env-based; manages admin accounts and sees all rooms. Holds no game.
//   admin  — persistent account (admins.json); hosts exactly one room at a time.
//   player — no account; joins a room by 4-digit code.
//
// Broadcasts are scoped to `${code}:hosts` and `${code}:players`.
function registerSocketHandlers(io, manager) {
  function broadcastRoom(code) {
    const room = manager.get(code);
    if (!room) return;
    manager.touch(code);
    io.to(`${code}:hosts`).emit('state', room.engine.publicState('host'));
    // One state per team, sent socket by socket: a team's locked answer must
    // never reach the other team or the big screen before the reveal. Rooms
    // live in this process, so every socket of the room is local. The team is
    // looked up at send time, so a redraw cannot leave a stale membership.
    const views = {};
    for (const id of io.sockets.adapter.rooms.get(`${code}:players`) || []) {
      const s = io.sockets.sockets.get(id);
      if (!s) continue;
      const team = playerTeam(room, s);
      const key = team || 'none';
      s.emit('state', (views[key] ||= room.engine.publicState('player', team)));
    }
  }

  // The team of a player socket; null for spectators and unassigned players.
  function playerTeam(room, socket) {
    return socket.data.role === 'player' ? room.engine.teamOf(socket.data.playerId) : null;
  }

  function superSnapshot() {
    return {
      admins: admins.list().map((a) => {
        const r = manager.findByAdmin(a.username);
        return { ...a, activeRoom: r ? r.code : null };
      }),
      rooms: manager.list()
    };
  }

  // Shared by admin:login and admin:resume: resolve (or open) the admin's
  // room and put the socket into the 'admin' role.
  function openAdminSession(socket, username, token) {
    let found = manager.findByAdmin(username);
    if (!found) {
      const created = manager.create(username);
      if (!created) {
        socket.emit('adminAuthError', { reason: 'Server is at capacity, try again shortly' });
        return;
      }
      found = { code: created.code, room: created.room };
    }
    socket.data.role = 'admin';
    socket.data.admin = username;
    socket.data.code = found.code;
    socket.data.sessionToken = token;
    socket.join(`${found.code}:hosts`);
    socket.emit('adminAuthOk', { code: found.code, username, token });
    socket.emit('state', found.room.engine.publicState('host'));
  }

  // The shared room password, when one is set: compared in constant time and
  // throttled per IP, so it cannot be guessed at socket speed. Returns the
  // reason to show, or null when the socket may go on.
  // The block check runs even with no password set, because the same throttle
  // also counts wrong room codes (see badRoomCode). A correct password does NOT
  // clear the counter: anyone in the class knows it, and clearing would let
  // them enumerate the 9,000 room codes by sending it with every guess.
  function roomPasswordRefusal(socket, password) {
    const ip = clientIp(socket, config.TRUST_PROXY, config.TRUST_PROXY_HOPS);
    if (roomPasswordThrottle.isBlocked(ip)) {
      logger.warn({ id: socket.id, ip }, 'room join throttled');
      return 'Too many attempts. Try again later.';
    }
    if (!config.SHARED_PASSWORD) return null;
    if (!safeEqual(password === undefined ? '' : password, config.SHARED_PASSWORD)) {
      roomPasswordThrottle.recordFailure(ip);
      return 'Wrong password';
    }
    return null;
  }

  // Cut a socket loose from the player it was speaking for.
  function detachPlayer(socket) {
    socket.leave(`${socket.data.code}:players`);
    socket.data.role = null;
    socket.data.code = null;
    socket.data.playerId = null;
  }

  // One socket per player. A duplicated tab copies the id, and a dropped
  // connection can linger here after its replacement has joined: the newest
  // socket wins, and the older one can no longer vote or, by closing, mark
  // the player as gone.
  function replaceOlderSockets(socket, code, playerId) {
    for (const s of socketsOf(code, playerId)) {
      if (s === socket) continue;
      detachPlayer(s);
      s.emit('replaced');
    }
  }
  function socketsOf(code, playerId) {
    return [...(io.sockets.adapter.rooms.get(`${code}:players`) || [])]
      .map((id) => io.sockets.sockets.get(id))
      .filter((s) => s && s.data.playerId === playerId);
  }

  // A join or spectate attempt with a code that matches no room.
  function badRoomCode(socket) {
    roomPasswordThrottle.recordFailure(
      clientIp(socket, config.TRUST_PROXY, config.TRUST_PROXY_HOPS)
    );
  }

  // Revoke every session of an admin and drop their live sockets out of the
  // admin role, except `keep`. Used when the password changes or the account is
  // removed: a revoked token alone would leave the tabs already open in charge.
  function kickAdmin(username, keep = null) {
    sessions.revokeAllForAdmin(username);
    const own = manager.findByAdmin(username);
    for (const s of io.sockets.sockets.values()) {
      if (s === keep) continue;
      if (own) s.leave(`${own.code}:hosts`); // whatever role it has now
      if (s.data.role === 'admin' && s.data.admin === username) {
        if (s.data.code) s.leave(`${s.data.code}:hosts`);
        s.data.role = null;
        s.data.admin = null;
        s.data.code = null;
        s.data.sessionToken = null;
        s.emit('adminAuthError', { reason: 'Your session was ended, please sign in again' });
      }
    }
  }

  // One game's trouble stays in that game: the error is logged, and the server goes on.
  function guard(what, fn) {
    try {
      return fn();
    } catch (err) {
      logger.error({ err, what }, 'could not be handled');
      return undefined;
    }
  }

  io.on('connection', (socket) => {
    socket.data.role = null; // 'super' | 'admin' | 'player'
    socket.data.code = null;
    socket.data.admin = null;
    socket.data.sessionToken = null;

    // Per-socket rate limiting: drop bursts, disconnect flooders.
    socket.use((packet, next) => {
      const now = Date.now();
      const rl = socket._rl || (socket._rl = { start: now, count: 0 });
      if (now - rl.start > config.RL_WINDOW_MS) {
        rl.start = now;
        rl.count = 0;
      }
      rl.count++;
      if (rl.count > config.RL_DISCONNECT_AT) {
        logger.warn({ id: socket.id }, 'socket flooding — disconnecting');
        socket.disconnect(true);
        return;
      }
      if (rl.count > config.RL_MAX_EVENTS) return;
      next();
    });

    // The only way to listen to a client: the message is checked first (messages.js),
    // and whatever goes wrong ends with it.
    const on = (event, handler) => {
      if (!Object.hasOwn(MESSAGES, event)) throw new Error('not in messages.js: ' + event);
      socket.on(event, (payload) =>
        guard(event, () => {
          const { data, refusal } = read(event, payload);
          if (data) handler(data);
          else if (refusal) socket.emit(...refusal);
        })
      );
    };

    // Run fn(engine) only if this socket is an admin who OWNS its room, then broadcast.
    const asAdmin = (fn) => {
      if (socket.data.role !== 'admin') return;
      const room = socket.data.code && manager.get(socket.data.code);
      if (!room || room.hostAdmin !== socket.data.admin) {
        socket.emit('roomClosed');
        return;
      }
      const changed = fn(room.engine);
      if (changed !== false) broadcastRoom(socket.data.code);
    };

    const asSuper = (fn) => {
      if (socket.data.role !== 'super') return;
      fn();
      socket.emit('superState', superSnapshot());
    };

    // ================= SUPER-ADMIN =================
    on('super:login', ({ username, password }) => {
      const ip = clientIp(socket, config.TRUST_PROXY, config.TRUST_PROXY_HOPS);
      if (loginThrottle.isBlocked(ip)) {
        logger.warn({ id: socket.id, ip }, 'super-admin login throttled');
        socket.emit('superAuthError', { reason: 'Too many attempts. Try again later.' });
        return;
      }
      if (
        !admins.verifySuper(
          username,
          password,
          config.SUPER_ADMIN_USER,
          config.SUPER_ADMIN_PASSWORD
        )
      ) {
        loginThrottle.recordFailure(ip);
        logger.warn({ id: socket.id }, 'super-admin auth failed');
        socket.emit('superAuthError', { reason: 'Wrong super-admin credentials' });
        return;
      }
      loginThrottle.recordSuccess(ip);
      const token = sessions.issue('super');
      socket.data.role = 'super';
      socket.data.sessionToken = token;
      socket.emit('superAuthOk', { token });
      socket.emit('superState', superSnapshot());
    });

    // Resume a super-admin session from a previously issued token — no
    // password involved, so the client never needs to keep one around.
    on('super:resume', ({ token }) => {
      const s = sessions.verify(token);
      if (!s || s.role !== 'super') {
        socket.emit('superAuthError', { reason: 'Session expired, please sign in again' });
        return;
      }
      socket.data.role = 'super';
      socket.data.sessionToken = token;
      socket.emit('superAuthOk', { token });
      socket.emit('superState', superSnapshot());
    });

    on('super:logout', () => {
      if (socket.data.sessionToken) sessions.revoke(socket.data.sessionToken);
      socket.data.role = null;
      socket.data.sessionToken = null;
    });

    on('super:createAdmin', ({ username, password }) =>
      asSuper(() => {
        const r = admins.create(username, password, 'super');
        if (!r.ok) socket.emit('superError', { reason: r.error });
        else logger.info({ username }, 'admin created');
      })
    );

    on('super:removeAdmin', ({ username }) =>
      asSuper(() => {
        const code = manager.removeByAdmin(username); // close their room, if any
        if (code) io.to(`${code}:players`).emit('roomClosed');
        const r = admins.remove(username);
        kickAdmin(username);
        if (!r.ok) socket.emit('superError', { reason: r.error });
        else logger.info({ username, closedRoom: code || null }, 'admin removed');
      })
    );

    on('super:resetPassword', ({ username, password }) =>
      asSuper(() => {
        const r = admins.setPassword(username, password);
        if (!r.ok) socket.emit('superError', { reason: r.error });
        else {
          kickAdmin(username);
          logger.info({ username }, 'admin password reset by super');
        }
      })
    );

    on('super:refresh', () => asSuper(() => {}));

    // ================= ADMIN (host) =================
    // Login resolves the admin's room: resume the existing one, or open a new one.
    on('admin:login', ({ username, password }) => {
      const ip = clientIp(socket, config.TRUST_PROXY, config.TRUST_PROXY_HOPS);
      if (loginThrottle.isBlocked(ip)) {
        logger.warn({ id: socket.id, ip }, 'admin login throttled');
        socket.emit('adminAuthError', { reason: 'Too many attempts. Try again later.' });
        return;
      }
      if (!admins.verify(username, password)) {
        loginThrottle.recordFailure(ip);
        logger.warn({ id: socket.id }, 'admin auth failed');
        socket.emit('adminAuthError', { reason: 'Wrong username or password' });
        return;
      }
      loginThrottle.recordSuccess(ip);
      // verify() ignores spaces around the name: keep the account's own spelling,
      // or this session would not be found when the account's sessions are ended.
      const name = username.trim();
      openAdminSession(socket, name, sessions.issue('admin', name));
    });

    // Resume an admin session from a previously issued token — no password
    // resend on reconnect.
    on('admin:resume', ({ token }) => {
      const s = sessions.verify(token);
      if (!s || s.role !== 'admin' || !admins.exists(s.username)) {
        if (s) sessions.revoke(token);
        socket.emit('adminAuthError', { reason: 'Session expired, please sign in again' });
        return;
      }
      openAdminSession(socket, s.username, token);
    });

    on('admin:logout', () => {
      if (socket.data.sessionToken) sessions.revoke(socket.data.sessionToken);
      socket.data.role = null;
      socket.data.admin = null;
      socket.data.sessionToken = null;
    });

    on('admin:changePassword', ({ current, next }) => {
      if (socket.data.role !== 'admin') return;
      const r = admins.changePassword(socket.data.admin, current, next);
      if (r.ok) {
        logger.info({ username: socket.data.admin }, 'admin changed own password');
        // Sign out every other session (other tab/device) at once, then issue
        // this socket a fresh token.
        kickAdmin(socket.data.admin, socket);
        const token = sessions.issue('admin', socket.data.admin);
        socket.data.sessionToken = token;
        socket.emit('passwordChanged', { token });
      } else {
        socket.emit('hostError', { reason: r.error });
      }
    });

    // ---- Game controls (admin, room-owned) ----
    on('host:drawTeams', () =>
      asAdmin((e) => {
        const r = e.drawTeams();
        if (!r.ok && r.error) socket.emit('hostError', { reason: r.error });
        return r.ok;
      })
    );
    on('host:start', () =>
      asAdmin((e) => {
        const r = e.start();
        if (!r.ok && r.error) socket.emit('hostError', { reason: r.error });
        return r.ok;
      })
    );
    on('host:next', () => asAdmin((e) => e.next().ok));
    on('host:reveal', () => asAdmin((e) => e.hostReveal()));
    on('host:reset', () => asAdmin((e) => (e.resetMatch(), true)));
    on('host:resetHistory', () => asAdmin((e) => (e.resetHistory(), true)));
    on('host:setStack', ({ stackId }) => asAdmin((e) => e.setStack(stackId)));
    on('host:endMatch', () => asAdmin((e) => e.endMatch().ok));
    on('host:setTimer', ({ seconds }) => asAdmin((e) => e.setTimer(seconds)));
    on('host:setWinScore', ({ score }) =>
      asAdmin((e) => {
        if (e.setWinScore(score)) return true;
        socket.emit('hostError', {
          reason:
            'Target score must be a whole number 1-20, and can only be changed before the match starts.'
        });
        return false;
      })
    );
    on('host:setPickFirst', ({ on: wanted }) => asAdmin((e) => e.setPickFirst(wanted)));
    on('host:setPickSeconds', ({ seconds }) => asAdmin((e) => e.setPickSeconds(seconds)));
    on('host:setLook', ({ look }) =>
      asAdmin((e) => {
        if (e.setLook(look)) return true;
        socket.emit('hostError', { reason: 'The look can’t change while a question is open.' });
        return false;
      })
    );
    // The question number keeps a late click from skipping the next one.
    on('host:startDiscussion', ({ question }) =>
      asAdmin((e) => question === e.game.questionNumber && e.startDiscussion())
    );
    on('host:setDifficulty', ({ tiers }) => asAdmin((e) => e.setDifficulty(tiers)));
    on('host:rerollNames', () => asAdmin((e) => e.rerollNames()));
    on('host:setName', ({ team, name }) => asAdmin((e) => e.setName(team, name)));

    on('host:closeRoom', () => {
      if (socket.data.role !== 'admin' || !socket.data.code) return;
      const room = manager.get(socket.data.code);
      if (!room || room.hostAdmin !== socket.data.admin) return;
      const code = socket.data.code;
      io.to(`${code}:players`).emit('roomClosed');
      manager.remove(code);
    });

    // ================= PLAYER =================
    on('player:join', ({ playerId, name, password, code }) => {
      const refused = roomPasswordRefusal(socket, password);
      if (refused) {
        socket.emit('joinError', { reason: refused });
        return;
      }
      const c = code.trim();
      const room = manager.get(c);
      if (!room) {
        badRoomCode(socket);
        socket.emit('joinError', { reason: 'No game with that code', badCode: true, code: c });
        return;
      }
      const res = room.engine.join(playerId, name);
      if (!res.ok) {
        socket.emit('joinError', { reason: res.error });
        return;
      }
      replaceOlderSockets(socket, c, playerId);
      if (socket.data.role === 'player') {
        const old = { ...socket.data };
        detachPlayer(socket);
        // Moving to another game is leaving the first one. Only now: a refused join
        // must not cost the place in it.
        const left = old.code !== c && manager.get(old.code);
        if (left && left.engine.leave(old.playerId)) broadcastRoom(old.code);
      }
      socket.data.role = 'player';
      socket.data.code = c;
      socket.data.playerId = playerId;
      socket.join(`${c}:players`);
      const pick = room.engine.pickOf(playerId); // after a refresh, for this player only
      socket.emit('joined', {
        playerId,
        publicId: res.publicId,
        name: res.name,
        code: c,
        look: room.engine.look, // so that the page can have its lettering first
        ...(pick === null ? {} : { pick })
      });
      broadcastRoom(c); // includes this socket, with its own team's view
    });

    on('team:vote', ({ answer, question }) => {
      if (socket.data.role !== 'player') return;
      const room = socket.data.code && manager.get(socket.data.code);
      if (room && room.engine.vote(socket.data.playerId, answer, question)) {
        broadcastRoom(socket.data.code);
      }
    });

    // A first pick. The answer goes back to this player and to nobody else; the
    // ticker below tells the room how many have picked.
    on('player:pick', ({ answer, question }) => {
      if (socket.data.role !== 'player') return;
      const room = socket.data.code && manager.get(socket.data.code);
      const saved = !!room && room.engine.pick(socket.data.playerId, answer, question);
      socket.emit('pick', { question, saved: !!saved, ...(saved ? { answer } : {}) });
      if (saved === 'done') broadcastRoom(socket.data.code);
    });

    on('player:leave', () => {
      if (socket.data.role !== 'player') return;
      const { code, playerId } = socket.data;
      detachPlayer(socket);
      const room = manager.get(code);
      if (room && room.engine.leave(playerId)) broadcastRoom(code);
    });

    // The page's own way to leave. It names the place, which only its owner can, so it
    // also works on a new connection after leaving while offline. The page asks again
    // until it gets the answer.
    on('player:finishLeaving', ({ playerId, code }) => {
      const c = code.trim();
      const room = manager.get(c);
      if (room) {
        socketsOf(c, playerId).forEach(detachPlayer);
        if (room.engine.leave(playerId)) broadcastRoom(c);
      }
      socket.emit('left', { playerId });
    });

    // ================= SPECTATOR (read-only big screen) =================
    // Joins the room's player broadcast group but never enters the game:
    // not in the roster, cannot vote, and sees the player view of the state
    // (so the correct answer stays hidden until reveal, same as players).
    on('spectator:join', ({ code, password }) => {
      const refused = roomPasswordRefusal(socket, password);
      if (refused) {
        socket.emit('spectateError', { reason: refused });
        return;
      }
      const c = code.trim();
      const room = manager.get(c);
      if (!room) {
        badRoomCode(socket);
        socket.emit('spectateError', { reason: 'No game with that code', badCode: true });
        return;
      }
      socket.data.role = 'spectator';
      socket.data.code = c;
      socket.join(`${c}:players`);
      socket.emit('spectating', { code: c, look: room.engine.look });
      socket.emit('state', room.engine.publicState('player'));
    });

    socket.on('disconnect', () =>
      guard('disconnect', () => {
        const { code, playerId } = socket.data;
        if (!code || !playerId) return;
        const room = manager.get(code);
        if (room && room.engine.setConnected(playerId, false)) broadcastRoom(code);
      })
    );
  });

  // Per-room question timer: moves on when a deadline passes, and shows new first
  // picks at most twice a second.
  const ticker = setInterval(() => {
    for (const { code } of manager.list()) {
      const room = manager.get(code);
      if (!room || room.timerFailed) continue;
      room.timerFailed = true; // unless it gets to the end: log an error once, not forever
      guard('timer', () => {
        if (room.engine.checkTimeout()) broadcastRoom(code);
        room.timerFailed = false;
      });
    }
  }, 500);
  if (ticker.unref) ticker.unref();

  // Idle-room sweeper.
  const sweeper = setInterval(() => manager.sweep(), 60 * 1000);
  if (sweeper.unref) sweeper.unref();

  return { broadcastRoom };
}

module.exports = { registerSocketHandlers };
