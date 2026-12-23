# Why Team Quiz runs as one copy

**Run exactly one copy (replica) of the server. Two or more do not work today**, with or
without Redis: a player who reaches a different copy from their host is told that the game
doesn't exist. This document explains why, what is already in place, and what is missing.

## The plan that doesn't work

The README used to suggest:

> Run multi-replica by moving game state behind a Redis adapter with sticky sessions.

That sentence contains two ideas, and neither does what it sounds like.

**The Socket.IO Redis adapter does one thing:** it makes `io.to(room).emit(...)`
on replica A reach sockets connected to replica B. It relays _messages_. It does
not move, share, or replicate application state. Game state in this app lives here:

```js
// src/rooms.js
this.rooms = new Map(); // code -> { engine, createdAt, lastActivity, hostAdmin }
```

That is a plain `Map` in one Node process. The adapter never touches it.

**Sticky sessions don't rescue this**, because sticky is _per client_. It
guarantees that one player keeps hitting the same replica across reconnects. It
says nothing about where their _teammates_ land. Player 1 sticks to replica A,
player 2 sticks to replica B — and replica B has never heard of room 4271, so
`manager.get('4271')` returns `null` and player 2 is told the room doesn't
exist, on a service that is running perfectly.

Sticky sessions solve "keep a client on one replica". The problem here is
"keep a _game_ on one replica". Different problem, different tool.

There is a second, quieter bug in the naive plan. Each replica runs this:

```js
// src/socketHandlers.js
const ticker = setInterval(() => {
  /* ... engine.checkTimeout() ... */
}, 500);
```

If replicas shared game state, every replica would run its own ticker over every
room. Three replicas would fire three `reveal()` calls on the same question the
moment a timer expired.

## The design that would work (not built)

The saving grace is a property of the domain: **games are islands.** Room 4271
never needs to know anything about room 8830. That makes a game a perfect unit of
sharding.

So instead of sharing game state, **exactly one replica would own any given game**,
and the ingress would route by room code:

```yaml
# nginx ingress
nginx.ingress.kubernetes.io/upstream-hash-by: '$arg_room'
```

Every connection carrying `?room=4271` would hash to the same pod. Game state could
stay in memory, the engine synchronous and the ticker correct, because each room
would have exactly one owner. No locks, no `WATCH`/`MULTI`, no serialising a
`GameEngine` into JSON on every vote.

This is _room affinity_, and it is not the same thing as sticky sessions.

### What is missing

Adding that annotation today does nothing useful:

- **The pages don't send the room code when they connect.** They all call `io()` with
  no parameters, so the ingress has nothing to hash. The code only arrives later,
  inside the join message.
- **Room codes are random.** The pod that handles the host's sign-in picks one
  (`_newCode` in `src/rooms.js`), and nothing makes that the pod the code hashes to. The
  code would have to be chosen first, the host would reconnect with it, and the pod it
  lands on would create the room.
- **Sign-in sessions and login limits are kept per process** (`src/sessions.js`,
  `src/loginThrottle.js`). A host who lands on another pod has to sign in again, and
  signing out or changing a password only reaches the sessions on the same pod.

`test/redis-vote.test.js` starts two servers on one Redis and checks that the second one
refuses the first one's room code.

## What Redis already shares

Two pieces of state are not per-game, and would break in ugly ways if each replica
kept its own copy:

| State                            | Where           | What breaks without sharing                                                                                                                      |
| -------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Admin accounts                   | `src/admins.js` | An admin created on pod A cannot log in on pod B. Logins appear to work or fail at random depending on which pod you hit. The worst kind of bug. |
| Question history (`usedByStack`) | `store.js`      | Each pod thinks different questions have been asked, so the "don't repeat questions" guarantee quietly dies.                                     |

Both now have two interchangeable backends behind **the same synchronous
interface**:

- **file** (default, `REDIS_URL` unset) — exactly the old behaviour. Single node,
  atomic JSON files. `npm start`, the test suite and plain Docker Compose are
  completely unaffected.
- **redis** (`REDIS_URL` set) — kept outside the server, ready to be shared. Useful with
  one copy too: the accounts and history no longer depend on that server's disk.

### Why the interface stayed synchronous

`store.getUsed()` is called from `GameEngine.publicState()`, which runs on
**every broadcast**. Making it `async` would have turned the entire engine
async — and `GameEngine` is the cleanest, purest, most testable part of this
codebase. Not worth it.

Instead the Redis backend keeps an in-memory cache that is:

1. loaded once at `init()`, before the server starts listening;
2. updated immediately on our own writes (write-through), so the next read is correct;
3. refreshed when _another_ replica publishes a change (pub/sub invalidation).

### Why concurrent writes don't clobber each other

Every write uses a **native atomic Redis operation** — `SADD` for used questions,
`HSET`/`HDEL` for admins — never read-modify-write. Two replicas marking
different questions used at the same instant both survive; two replicas creating
different admins both survive. There is a sub-millisecond window in which one
replica's cache is stale, and the worst case it can produce is a question
repeating once. Acceptable. A lost admin account would not have been.

There is a test for exactly this property
(`test/redis-backend.test.js` → "concurrent writes MERGE — no replica clobbers
the other").

### Migration is automatic

On first boot with `REDIS_URL` set, if Redis has no admins but a local
`admins.json` exists, it is seeded into Redis. Moving from the EC2 box to EKS
does not mean recreating every admin account by hand.

## The trade-off you are accepting

Game state lives in one pod's memory. **If that pod dies mid-game, that game is
lost.** Players see the room disappear, and the host signs in again and starts a
new game.

This is a real cost and it should be a conscious choice, not an accident. It is
acceptable here because:

- games are short (~20 minutes) and scheduled, not 24/7;
- you control when deployments happen, so you simply don't deploy during a session;
- a `PodDisruptionBudget` cannot help while there is one copy: it would only block node
  drains, so the chart leaves it off.

The alternative — serialising the whole `GameEngine` into Redis with optimistic
locking on every vote, plus a leader-elected ticker — buys you survival of a pod
death mid-game, at the cost of rewriting the core of the app. That is a much
bigger project, and it is not needed for the load this thing will ever see:
ten concurrent games of ten players is a hundred sockets. A single small instance
idles through that.

**Scale is not why you would run this on Kubernetes.** Running where the rest of
the platform runs, with the same deployment story and the same observability, is.
Be honest about that when you propose it.

## Running it

Single node (unchanged, still the default):

```bash
npm start
```

With Redis, still one copy:

```bash
# .env
REDIS_URL=redis://redis:6379

docker compose --profile redis up -d
```

Run the Redis backend tests (skipped by default):

```bash
docker run --rm -d --name tq-redis-test -p 127.0.0.1:6399:6379 redis:7-alpine
REDIS_TEST_URL=redis://127.0.0.1:6399 npm test
docker stop tq-redis-test
```
