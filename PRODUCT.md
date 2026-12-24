# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Players:** people in early-talent and onboarding sessions, on their own phone or laptop. They join with a 4-digit code and a name, with no account. Their job is to follow the question, talk it over with their team and cast the team's one vote.
- **Hosts ("admins" in the code):** the people running a session. They sign in, share the code, draw teams, pace the questions and read questions and explanations aloud, all while managing a live group. Several hosts can run separate games at once.
- **Super-admin:** one operator who creates and removes host accounts, resets passwords and sees active games. Does not host from that account.
- **Spectators:** a room or call looking at a shared read-only display.

## Product Purpose

Team Quiz is a real-time quiz for two teams, covering technical topics. It exists to get people discussing and reasoning together. Success is a session where teams talk through each answer and learn from the explanation. When that conflicts with speed, scoring or spectacle, discussion wins.

## Positioning

Each team has a single vote that locks once cast, so members must agree before answering. Both teams see the same question at the same time, and the answer and explanation appear only when both have voted, the timer runs out or the host reveals. Being fastest earns nothing.

## Operating Context

- Sessions are mixed: some in a room, some remote on a call. Every surface must work in both, including the big screen on a projector and through screen sharing.
- Session flow: host signs in and gets a code; players join the lobby; host draws two random teams, picks a question set and starts; teams vote; the answer reveals; host moves on; the match ends with a full recap.
- The host screen shows the correct answers during a question, so it must stay private. The shared display is the separate spectator view, which never shows the answer before the reveal.
- Surfaces: play (`/`), host (`/host.html`), big screen (`/spectate.html`), super-admin (`/admin.html`), session guide (`/guide.html`), technical overview (`/tech.html`).

## Capabilities and Constraints

- Static HTML, CSS and JavaScript served by Express, with Socket.IO for live updates. No front-end framework and no build step; keep it that way.
- The interface stays in English. Question content may be in another language (one set is in Italian).
- Default target is 3 points; the host can set 1 to 20 before a match, and it locks during play. A team must also be ahead to win, so ties play on.
- First picks (off by default, set before a match): everyone picks an answer alone, then the team sees how many chose each one, without names, and talks. Picking takes 45 seconds by default; the host can set 20 to 120 or move on early.
- Looks: the host picks Maths primer (default), Road sign or Plain for the players' pages and the big screen, before the match, after it, or for the next question while an answer is shown.
- Default timer is 60 seconds per question; the host can change it or turn it off.
- Questions have four options, a topic, an explanation and a difficulty tier: medium, hard or pro. The host can filter tiers.
- Questions do not repeat within a set until it is used up or the host resets the history.
- The host can edit or reroll the humorous team names, redraw teams, force a reveal and end a match early.
- Rooms are temporary; host accounts and question history persist.
- Sound on reveal is synthesized in the browser and can be muted.
- The server sends a Content Security Policy that front-end work must respect: scripts, fonts and connections from the same origin only, and no inline scripts.
- Terminology: game code, host, lobby, draw teams, question set, reveal, match, recap, big screen, first picks, look.

## Brand Commitments

- The product name is "Team Quiz".
- No company brand, logo or brand guidelines have been specified.

## Evidence on Hand

- 18 question sets with 664 questions in `questions/`, covering topics such as Java and DevOps, cloud, security, networking, databases, Linux, Git and AI.
- 16 team names in `src/teamNames.js`.
- No testimonials, usage figures, session photos or logo in the repository. Do not invent them.

## Product Principles

1. **Discussion before speed.** Give teams room to read, talk and agree; never reward the quickest tap.
2. **One team, one vote.** Make it clear that a vote speaks for the whole team and cannot be undone.
3. **The explanation is the payoff.** Give the reason behind an answer as much care as the result.
4. **The host is busy with people.** The next action should be obvious at a glance during a live session.
5. **Same game, in the room or remote.** No one should need to be physically present to follow what is happening.

## Accessibility & Inclusion

WCAG 2.2 AA is required on every surface: sufficient contrast, full keyboard use, screen reader support including live game updates, and no information conveyed by color alone (teams, votes, correct and wrong answers).
