# Changelog

Newest first. Dates are from git. Versions before 1.5.0 are not in git: those entries come
from an older version of the technical overview.

## 1.16.0 (2026-12-24)

### Added

- Looks. The host picks one in Match settings, with a small preview of each: **Maths primer**
  (as before, and the default), **Road sign** (a deep green page with a thin white border,
  bold white lettering and yellow for "selected" and the main button) or **Plain** (a white
  card on pale grey-blue, blue buttons and plain modern lettering).
- The players' pages and the big screen follow at once in the lobby and after the match. A
  look chosen while an answer is shown comes with the next question, so nothing moves while
  people read. While a question is open, it can't be changed. Late joiners get it too, and
  it stays for the next match in the same game. The host panel, the join form and all other
  pages stay in Maths primer.
- Layout and behaviour are the same in every look, and every question fits in every look.
  Teams keep their patterns, dots and stripes, everywhere.

### Changed

- GitHub's checks run the tests in more parallel jobs. They run once for a pull request, and
  again when it reaches `main`, instead of twice at the same time.

### Fixed

- On small phones, "More answers below" could take the place of the reminder in the last
  10 seconds although every answer was visible. The reminder now takes less room there.
- A copy of our font installed on the computer can no longer be mistaken for ours, and the
  page is fitted again whenever a font arrives late.

## 1.15.1 (2026-12-23)

### Fixed

- In the last 10 seconds, "More answers below" could take the place of the note "Your last
  pick wasn't saved", although all the answers were on screen (68 of 664 questions at
  1280x720, 17 at 1366x768). The page now measures each text of the lock bar beside the
  button it is shown with.

## 1.15.0 (2026-12-23)

### Added

- First picks, off by default. The host can have everyone pick an answer alone before the
  teams talk. Each team then sees how many of them chose each answer, without names, talks,
  and locks in one answer as before. Picking takes up to 45 seconds; the host can set 20 to
  120, or start the discussion early. The question's own time starts with the discussion.
  In wide windows the line above the question starts with the step: "First picks" or
  "Team answer". On phones the question number stays wherever it fits on that line.
- Teams of two or three are told, when teams are drawn and while they pick, that others may
  work out their pick.
- At the reveal, a line says how many had the right answer before the team talked. The host,
  the big screen and the other team see it only when at least four people picked, and read
  "Fewer than 2" in place of 0 or 1. It never shows who.

### Privacy

- A pick is never sent to anyone but the person who made it. Who picked what is deleted when
  the picking ends, and is never logged, saved or put in the recap. Names are never
  shown, but in a small team, or when everyone picks the same, the numbers can give it away.
  The lobby and the guide say so.
- Leaving clears the player's name and everything of the game from the page. It also works
  while offline: the server hears about it as soon as the connection returns.

### Fixed

- After a refresh, the page could lose the player's place, so the next refresh asked them to
  join again. The old copy of the page no longer erases what the new one has stored.

## 1.14.4 (2026-12-23)

### Changed

- The server checks every message against one list of what each may contain
  (`src/messages.js`), and refuses the rest.
- An error while handling a message or a timer stays with that message or game, and is logged.
- A web address that can't be read gets a short, plain answer.

## 1.14.3 (2026-12-23)

### Added

- An invitation to another game no longer sends a player silently back to the one they are
  still in. The page says "You're still in game 1234" and offers to stay, or to leave and join
  the new one. An invitation to a game that doesn't exist costs nothing.
- On small windows where the explanation can't fit at the reveal, an "Explanation below"
  button leads to it.
- A small signature in the footer, and on the big screen with the final result.

### Changed

- At the reveal, the spacing and then the text shrink until the question, the answers, the
  verdict and the explanation are on screen together. Text stays at 16px or more. On small
  phones the page scrolls past the question if it has to, but never past the correct answer.
- The phone join form is more compact.
- Pages open sooner on a very slow network: a smaller connection library, and nginx also
  compresses styles and scripts. A server that is already running needs the `gzip_types` line
  from `infra/setup.sh` added to its nginx site by hand.

### Fixed

- The Join button was below the screen on phones of 375x667.
- Long team names crossed the border of an answer at the reveal, on the player page and the
  host panel.
- A player who moved to another game in the same tab stayed on the first game's list.

## 1.14.2 (2026-12-23)

### Added

- An automated check that draws all 664 questions on the player page at five window sizes.
- On small phones, where a long question may not fit, a "More answers below" button shows
  while the lock bar hides an answer. It goes away once the player has scrolled down.

### Changed

- The join page says what the game is about: "Two teams. One question. Think together."
- Technical overview and Admin moved from the top bar to a footer on every page.
- The top bar takes one line on phones, instead of three.

### Fixed

- At common laptop sizes the lock bar covered answer D, on most questions at 1280x720. The
  question, its four answers, the clock and the lock button now fit on screen together.
  Spacing shrinks first, then the text; answers stay at 16px or more.
- With always-visible scrollbars, as on Windows, the top bar stopped 15px short of the right
  edge on pages that don't scroll.
- Every new phase starts with its important part on screen: the lobby, your team, the
  question, the verdict or the final result, wherever you had scrolled to.
- A refresh could lose your team when the address held another game's code. The game you
  joined now wins, the address is corrected, and a wrong code no longer costs you your place
  in a game that is still open.
- Long code names made some pages scroll sideways on phones. They now break at sensible points.
- After a long explanation, the next question could be sized wrongly and hide an answer
  without saying so.

## 1.14.1 (2026-12-23)

### Added

- A favicon with the two overlapping circles.

### Changed

- The browser never sends a form by itself, even if a page's scripts don't load. No password
  was exposed before: the fields have no names, so there was nothing to send.

### Fixed

- Pressing Join before the page was ready reloaded it and lost the code and the name. The
  button now says "Connecting…" and the player joins as soon as there is a connection. The
  big screen had the same problem.
- Signing in on the host or admin page without a connection showed nothing. The button now
  says "Connecting…", and a message appears if the server can't be reached.

## 1.14.0 (2026-12-23)

### Added

- New design for every page: player screen, big screen, host panel, admin page, guide and
  technical overview (see `DESIGN.md`).
- Voting in two steps: select an answer, then lock it in.
- Keyboard and screen reader support, and reduced motion.
- A warning for the last 10 seconds, shown only to a team that hasn't locked in.
- "Leave game", and the same place back after a reload or a lost connection.
- On the big screen, each team's answer in its circle after the reveal, and the winner.

### Changed

- A locked answer is sent only to its own team until the reveal.
- The host panel hides the correct answer until the host asks for it, and asks before
  revealing while a team hasn't locked in.
- A player has one active tab: the newest takes over.
- Changing a password signs out the account's other open sessions at once.
- `/healthz` returns only an OK status.
- The server setup script installs Node.js 24.

### Fixed

- A question could come up twice in one match while others were left.
- The player rules always said 3 points, even when the host had set another target.
- The target score accepted values that weren't whole numbers.
- The top bar moved between pages.
- The scaling document said that several copies of the server could run.

## 1.13.3 (2026-12-20)

- Removing a host account or resetting its password ends its sessions at once.
- Wrong game codes count towards the limit on failed attempts.

## 1.13.2 (2026-12-02)

- Login limits can no longer be avoided behind an AWS load balancer by sending a false
  address.
- The room password has its own limit on wrong attempts.
- Node.js 24 for the Docker image and CI, and monthly dependency updates.
- Security updates for `engine.io`, `ws`, `proxy-addr`, `body-parser` and `qs`.

## 1.13.1 (2026-08-06)

- Security updates for `socket.io-parser`, `body-parser` and `brace-expansion`.

## 1.13.0 (2026-08-06)

- The host can set the target score for each room, from 1 to 20, before the match starts.

## 1.12.0 (2026-08-06)

- Optional Redis for host accounts and question history. Files remain the default.
- Safer defaults in the Helm chart, and `docs/scaling.md`.

## 1.11.0 (2026-07-11)

- New sets: Observability & Monitoring, and Python & Scripting (30 questions each).
- Security grows from 60 to 90 questions; Linux, Git and AWS grow to 40 each.
- 18 sets and 664 questions in total.

## 1.10.0 (2026-07-10)

- The big screen.
- Sounds at the reveal, made in the browser, with a mute button.
- Stray hidden files in the questions folder no longer stop the server from starting.

## 1.9.0 (2026-07-10)

- Sign-in sessions use temporary tokens instead of keeping the password in the browser, with
  a "Sign out" button.
- Repeated failed logins are blocked for a while.
- The player ID that others see can no longer be used to take over a player's place.

## 1.8.0 (2026-07-09)

- Docker Compose setup with optional automatic HTTPS, and a Docker image that keeps its data
  in a volume.
- CI builds the Docker image and checks that it starts.

## 1.7.0 (2026-07-09)

- Host accounts, created by a super-admin, replace the shared host password. Each host
  controls only their own room.

## 1.6.0 (2026-07-09)

- Several games at once, each in its own room with a 4-digit code.

## 1.5.0 (2026-07-08)

- First version in git, with 16 sets and 534 questions.
- New sets: Azure, Networking, Containers & Kubernetes, CI/CD & IaC, and Databases.

## Before git

- **1.4.0:** difficulties renamed to medium, hard and pro; automatic checks for question sets;
  a Security set.
- **1.3.0:** the host password can be changed from the host panel; the guide and technical
  overview get their current addresses, and the old ones redirect.
- **1.2.0:** difficulty levels, and no scripts inside the pages.
- **1.1.0:** question timer, ending a match early, switching set during a match, and a recap at
  the end.
