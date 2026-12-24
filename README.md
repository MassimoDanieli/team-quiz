# Team Quiz

Real-time two-team quiz game for early-talent sessions (18 topic sets, 664 questions).
Multiple hosts can run **concurrent games**: each host opens a room with a 4-digit code,
players join by code, and every game is isolated. Players are drawn into two teams, then
each team votes one answer per question. First to **3 points and ahead** wins; both teams
see each question at once and the answer reveals when both have voted.

Access has three levels: a **super-admin** (you) creates **admin** accounts; each admin
signs in and hosts their own room; **players** need no account and join by code.

Stack: Node.js + Express + Socket.IO. Live game state is in memory; the **history of
already-asked questions is persisted to disk** so questions don't repeat across
sessions or restarts until all 60 are used.

---

## Run locally

```bash
npm install
npm start            # http://localhost:3000
```

- Players: open `/`, enter the game code and a name, click Join.
- Hosts (admins): open `/host.html`, sign in with a username + password.
- Super-admin: open `/admin.html` to create admin accounts and watch active games.

**First-run setup:** set `SUPER_ADMIN_PASSWORD` (and optionally `SUPER_ADMIN_USER`,
default `superadmin`), start the server, sign in at `/admin.html`, and create at least
one admin account — until then nobody can host.

Environment variables:

| Var                    | Default              | Meaning                                                                                                             |
| ---------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `PORT`                 | `3000`               | HTTP port                                                                                                           |
| `WIN_SCORE`            | `3`                  | Points needed to win (must also be ahead)                                                                           |
| `SHARED_PASSWORD`      | _(empty)_            | If set, players must also enter this shared password to join. Empty = no player password.                           |
| `SUPER_ADMIN_USER`     | `superadmin`         | Username for the super-admin panel (`/admin.html`).                                                                 |
| `SUPER_ADMIN_PASSWORD` | _(empty)_            | Super-admin password. **Empty = the super panel is LOCKED** (no one can create admins). Set it on every deployment. |
| `ADMINS_FILE`          | `./data/admins.json` | Where admin accounts are stored (scrypt-hashed passwords). Keep it off version control.                             |
| `DATA_FILE`            | `./data/state.json`  | Where the used-question history is stored                                                                           |
| `QUESTIONS_DIR`        | `./questions`        | Directory of question-set files                                                                                     |
| `MAX_PLAYERS`          | `200`                | Cap on distinct players held in memory                                                                              |
| `LOG_LEVEL`            | `info`               | Pino log level (`debug`, `info`, `warn`, …)                                                                         |
| `TRUST_PROXY`          | `true`               | Read the client IP from `X-Forwarded-For` (login throttling). Set `false` only if no proxy sits in front.           |
| `TRUST_PROXY_HOPS`     | `1`                  | Proxies that append to `X-Forwarded-For`: 1 for Caddy, nginx or the ALB; 2 with a CDN (Cloudflare) before the ALB. |

## Production hardening

- **Security headers** via Helmet (CSP, HSTS, X-Frame-Options, nosniff, no `X-Powered-By`).
- **Per-socket rate limiting**: excess events are dropped and flooding sockets disconnected.
- **Input validation**: player ids, names (sanitised, length-capped) and answers are checked server-side; Socket.IO frame size is capped.
- **`GET /healthz`** returns `{"status":"ok"}` for monitoring / load-balancer probes, and nothing else.
- **Graceful shutdown** on SIGTERM/SIGINT (drains connections, then exits).
- **Structured logging** with pino (JSON; pipe through `pino-pretty` locally if you like).

```bash
SUPER_ADMIN_PASSWORD=pick-a-strong-one SHARED_PASSWORD=letmein npm start
```

## Tests

```bash
npm test
```

Node's built-in runner (`node --test`) covers, among others:

- **`test/engine.test.js`** — the `GameEngine` in isolation with an in-memory store: scoring, the win/tie rule, no-repeat + reset, vote locking, timer, difficulty tiers, and answer hiding. Fast, no sockets.
- **`test/top-bar.test.js`** — measures the top bar on every page in a real Chrome: nothing in it may move between pages, on signing in, or in a game. Skipped where Chrome isn't installed.
- **`test/fit.test.js`** — draws every question of every set on the player page in a real Chrome, at five window sizes: question, answers, clock and lock button must be on screen together, with answers at 16px or more. Skipped where Chrome isn't installed.
- **`test/more-answers.test.js`** — the same on small phones, where a question may not fit: whenever the lock bar hides an answer, the "More answers below" cue must show, cover nothing, go after scrolling, and work with a keyboard and a screen reader.
- **`test/question-sequence.test.js`** — a question must look the same whatever was on the page before it: all questions one after another, in a mixed order.
- **`test/no-sideways.test.js`** — no page may scroll sideways on phones: every question on the player page, the host panel and the big screen, open, revealed and in the recap.
- **`test/rejoin.test.js`** — a refresh or a wrong code must not cost a player their team, with and without a room password.
- **`test/phase-scroll.test.js`** — every new phase starts with its important part on screen, and updates within a phase don't move the page.
- **`test/reveal.test.js`** — at the reveal, the verdict and the explanation of every question are on screen at nine window sizes, or a cue leads to the rest; the correct answer always stays in view.
- **`test/invitation.test.js`** — an invitation to another game asks before anything happens, and no choice or wrong code costs a place by accident.
- **`test/join-form.test.js`** — the Join button is on screen without scrolling, down to 375x667.
- **`test/long-names.test.js`** — the longest team names stay inside the answer's border on the player page, the host panel and the big screen.
- **`test/signature.test.js`** — the signature moves nothing, makes no page longer and never shows during a question.
- **`test/page-weight.test.js`** — the connection library is the small one, and nginx compresses styles and scripts.
- **`test/first-picks.test.js`**, **`first-picks-words.test.js`** — the rules of first picks, and every version of the line at the reveal.
- **`test/first-picks-privacy.test.js`** — reads every message to every page, the logs, the saved files and Redis: nobody may learn someone else's pick.
- **`test/first-picks-fit-*.test.js`**, **`first-picks-pages.test.js`** — with first picks on, every question fits as well as without them, and always on the big screen.
- **`test/look.test.js`** — the look of a game on the server: only the three known names, never during a question, and the same for everyone in the game.
- **`test/look-pages.test.js`** — the look on the real pages: late joiners, refreshes, a change chosen at the reveal and slow networks. The game is never seen in the wrong look, and only the fonts in use are downloaded.
- **`test/look-fonts.test.js`** — only our own fonts count, also where the same font is installed, and one that comes late leaves everything on screen.
- **`test/reminder.test.js`** — on small phones, "More answers below" replaces the reminder of the last seconds only while an answer is hidden.
- **`test/answer-hover.test.js`** — a selected answer under the mouse, in every look.
- **`test/look-contrast.test.js`** — WCAG AA contrast in every look and every state, measured on the real pages.
- **`test/look-*-big-screen.test.js`**, **`look-road-sign-*`**, **`look-plain-*`** — every question fits in every look: the fit, reveal and first-picks tests above, run again.
- **`test/first-picks-flow.test.js`** — a real game with first picks: by keyboard, with a refresh in every step, and from the host panel.
- **`test/bad-input.test.js`** — every event and web address with values no page would send, and random ones while a match is played: they are refused, and the match goes on.
- **`test/same-tab.test.js`** — in Chrome: while a page reloads, its old copy doesn't erase the player's place.
- **`test/rooms.test.js`** — the `RoomManager`: unique codes, per-room isolation, capacity, idle sweep, and per-admin lookup.
- **`test/admins.test.js`** — the admin store: validation, scrypt hashing (no plaintext on disk), verify/reset/change/remove, and super-admin verification.
- **`test/game.test.js`** — the real server over live sockets: game logic end-to-end, admin + super-admin authentication, room isolation, input sanitisation and `/healthz`.

## Development

```bash
npm run lint          # ESLint
npm run format        # Prettier (write)
npm run validate      # check every question set (schema + answer-bias guards)
npm run format:check  # Prettier (check only)
```

CI runs lint, format check and tests on every pull request and on `main` (`.github/workflows/ci.yml`). The test files are dealt out over 16 parallel jobs, new files included. There, a missing Chrome is an error, not a skip.

## Project structure

```
server.js            entry point: express app, helmet, Socket.IO, listen, graceful shutdown
store.js             persistence for per-set "already asked" history (atomic file writes)
src/
  config.js          env + paths
  logger.js          pino logger
  questions.js       loads question sets from a directory
  game.js            GameEngine — the whole game state machine (no transport concerns)
  socketHandlers.js  wires Socket.IO events to the engine (auth, rate limiting, broadcast)
  validation.js      name/answer input helpers
  teamNames.js       funny team-name pool
  util.js            shuffle
questions/           one JSON file per question set
public/              player, host, big screen, admin and guide pages, with their styles
test/                unit + integration tests
infra/               Terraform (EC2 + nginx + HTTPS)
```

---

## Access & accounts

Three roles, by design:

- **Super-admin** — one, env-based (`SUPER_ADMIN_USER` / `SUPER_ADMIN_PASSWORD`).
  Signs in at `/admin.html`. Creates and removes admin accounts, resets their passwords,
  and sees every active game. Holds no game of its own. If you want to host, give
  yourself an admin account too.
- **Admin** — a persistent account (stored in `ADMINS_FILE`, scrypt-hashed). Signs in at
  `/host.html`, hosts **one room at a time**, and controls only their own room. Can change
  their own password from the host panel. Logging in again resumes the same room rather
  than opening a second one.
- **Player** — no account. Joins a specific room with the 4-digit code and a nickname.

Rooms are **ephemeral** (in memory, swept after a few idle hours or when the host closes
them); admin accounts are **persistent**. Removing an admin also closes any game they are
running. Admins cannot create other admins — only the super-admin can.

---

## How a session works

1. A host (admin) opens `/host.html` and signs in. A **4-digit game code** is created
   for their room; they share the code (or the copy link) with their players.
2. Players open `/`, enter the code and a name, and land in that host's lobby. (Code,
   name and a random id are saved in the browser, so a refresh rejoins the same room.)
   The host clicks **Draw teams** — connected players split randomly into two teams
   (8 → 4 + 4; odd numbers handled, Team A gets the extra). **Redraw** reshuffles.
3. Host (optionally) edits or rerolls the funny team names, then clicks **Start game**.
4. Each question appears on every screen at once. A team agrees offline, any member
   taps the answer, and the team's vote locks.
   With **Pick alone first, then discuss** on (Match settings, before the match), everyone
   first saves a pick of their own. Then each team sees how many chose each answer, not who.
   **Look** (Match settings) changes how the players' pages and the big screen look: Maths
   primer, Road sign or Plain. During an answer, it applies from the next question.
5. When both teams have voted the answer reveals automatically (correct = +1). The host
   can also force **Reveal**, then **Next question**.
6. First team to the win score while ahead wins. If both tie at the threshold, play
   continues until one pulls ahead.

### No repeats

Every question has a stable id. Each new question is drawn at random from the ones not
yet used in the chosen set and difficulty, and is recorded immediately. When those run
out, only their history clears; other difficulties keep theirs. Even then, a match does
not repeat a question it has already asked while others are left, and the same question
never comes up twice in a row. The host panel shows how many of the set are used.

- **New match** — resets scores and teams (players stay), but **keeps** the question
  history, so the next match continues with fresh questions.
- **Reset question history** — clears the used list so questions can appear again
  (e.g. to start a brand-new run). A match in progress still avoids its own questions.

---

## Deploy on Ubuntu (EC2)

1. Install Node LTS:
   ```bash
   curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
   sudo apt-get install -y nodejs
   ```
2. Copy the project, install deps:
   ```bash
   cd /opt/team-quiz && npm install --omit=dev
   ```
3. systemd unit `/etc/systemd/system/team-quiz.service`:
   ```ini
   [Unit]
   Description=Team Quiz
   After=network.target

   [Service]
   WorkingDirectory=/opt/team-quiz
   ExecStart=/usr/bin/node server.js
   Environment=PORT=3000
   Environment=WIN_SCORE=3
   Environment=SUPER_ADMIN_PASSWORD=change-me
   # Environment=SUPER_ADMIN_USER=superadmin
   # Environment=SHARED_PASSWORD=letmein
   # Environment=DATA_FILE=/var/lib/team-quiz/state.json
   # Environment=ADMINS_FILE=/var/lib/team-quiz/admins.json
   Restart=on-failure
   User=ubuntu

   [Install]
   WantedBy=multi-user.target
   ```
   ```bash
   sudo systemctl daemon-reload && sudo systemctl enable --now team-quiz
   ```
   If you set `DATA_FILE` outside the app dir, make sure that directory exists and is
   writable by the service user (`sudo mkdir -p /var/lib/team-quiz && sudo chown ubuntu /var/lib/team-quiz`).
4. nginx reverse proxy (the Upgrade/Connection headers are required for WebSockets):
   ```nginx
   server {
     listen 80;
     server_name quiz.example.com;
     location / {
       proxy_pass http://127.0.0.1:3000;
       proxy_http_version 1.1;
       proxy_set_header Upgrade $http_upgrade;
       proxy_set_header Connection "upgrade";
       proxy_set_header Host $host;
       proxy_set_header X-Real-IP $remote_addr;
       proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
       proxy_set_header X-Forwarded-Proto $scheme;
     }
   }
   ```
   Add TLS (certbot) and open 80/443 in the security group.

---

## Run with Docker

The image runs as the non-root `node` user and persists both the question history
(`DATA_FILE`) and the admin accounts (`ADMINS_FILE`) under `/data`, which is created and
owned by `node` at build time so a mounted volume is writable.

```bash
cp .env.example .env && chmod 600 .env   # set SUPER_ADMIN_PASSWORD at least
docker compose up -d                     # app on 127.0.0.1:3000, state in the quiz-data volume
```

Add automatic HTTPS with a Caddy reverse proxy (obtains/renews a Let's Encrypt cert for
`QUIZ_DOMAIN`, and forwards WebSocket/Socket.IO transparently):

```bash
docker compose --profile proxy up -d
```

By default the app is also bound to `127.0.0.1:3000` on the host for local debugging.
Remove the `ports:` block under the `app` service if you want Caddy to be the only
entry point.

Persistence lives on the named `quiz-data` volume. Back it up with:

```bash
docker run --rm -v team-quiz_quiz-data:/data -v "$PWD":/backup alpine \
  tar czf /backup/quiz-data-$(date +%F).tgz -C /data .
```

Migrating from the systemd/EC2 deployment (state in `/var/lib/team-quiz/`)? Copy `state.json`
into the volume before the first `up`. A `Dockerfile` and a Kubernetes/Helm chart (`deploy/`)
are also included for running the same image on the EKS platform.

## Question sets

Questions live in `questions/`, one JSON file per set. The host picks which set to play
from a dropdown in the lobby, and the "already asked" history is tracked **per set**, so
each set exhausts its own pool independently.

18 sets ship in `questions/` (664 questions in total) — Linux, AWS, Azure, Networking,
Cisco-style, Security, Containers & Kubernetes, CI/CD & IaC, Databases, AI, Java/DevOps
and a few for fun.
Every question carries a difficulty tier (`medium` / `hard` / `pro`); the host can filter
tiers live. `scripts/validate-sets.js` (run by `npm run validate` and in CI) checks each
set for schema, answer-position balance, length bias, and duplicates. The host panel shows
a used/total counter per set and a per-set "Reset question history".

Each set file:

```json
{
  "id": "java-devops-core",
  "name": "Java & DevOps · Core",
  "description": "Shown under the selector.",
  "order": 1,
  "questions": [
    {
      "id": "q001",
      "topic": "Java",
      "text": "…",
      "options": ["…", "…", "…", "…"],
      "correct": 0,
      "explanation": "Shown to both teams after the vote."
    }
  ]
}
```

`correct` is the zero-based index. `order` controls the position in the dropdown. To add a
set, drop a new file in `questions/` and restart the service — no code change. Ids only need
to be unique within their own set. `build_sets.py` is the tool used to create the shipped
sets, but the files are the source of truth and can be edited directly.

The explanation is revealed only after both teams vote (the host also sees it during the
question, to read aloud).

## Persistence: why a file, not a database

The only thing that needs to survive restarts is the small set of used-question ids, so
the persistence layer (`store.js`) writes an atomic JSON file. The interface is tiny —
`getUsed` / `markUsed` / `resetUsed` — so if you later want a real database (e.g. to keep
match history, leaderboards, or run multiple rooms) you can swap `store.js` for a SQLite
implementation without changing `server.js`. SQLite (single file, no server) is the
natural next step; Postgres only if you go multi-instance.

## Changelog

See [CHANGELOG.md](CHANGELOG.md).

## Possible next steps

- Run more than one copy. This does not work today: the pages would have to send the room code when they connect, and codes would have to be chosen so that they lead back to the right copy ([docs/scaling.md](docs/scaling.md)). Note: this is about running where the rest of the platform runs, **not** about load — ten concurrent games is a hundred sockets, which one small instance handles without noticing.
- Deploy on the EKS platform using the included Helm chart (`deploy/helm/`).
- Keep growing the question library as the programme runs.
