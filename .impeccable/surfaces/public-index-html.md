---
version: 1
slug: "public-index-html"
primary_target: "public/index.html"
related_targets: ["public/spectate.html"]
---

Surface: player game screen (`public/index.html`), then big screen (`public/spectate.html`).

- **Scope:** replacement visual world, production code. Player screen first, big screen second. Host, admin, guide and tech pages keep the old look for now.
- **Mode:** Operate.
- **Audience and job:** early-talent teams in a classroom or on a call read one question, talk it through and commit to one answer.
- **Proof:** real question sets and real game state only.
- **Constraints:** no build step, same-origin CSP, English UI, WCAG 2.2 AA. 2x2 answers only when all four are 40 characters or fewer on a wide screen. A selection is private until locked; a locked answer reaches only that team until the reveal. An unlocked selection at time-out counts as no answer.
- **Out of scope:** chat, speed bonuses, confetti, countdown drama.

## Direction contract

- **THESIS:** The question is the page. Two team circles close as each team commits, and the answer appears where they overlap. Refuses the quiz-show stage and the dark developer dashboard.
- **OWN-WORLD:** 1970s modern-maths primer. Pale green ground #E3F1E7, dark green ink #12302A, white answers, Andika throughout. Team A is blue #2450B8 with dots, Team B orange #F07A2B with stripes; those colours belong only to the teams. Flat colour, ink outlines, no shadows.
- **STORY:** Read it, talk it over, pick, lock it in together, then learn why. Actions: choose an answer, change it, lock it for the team.
- **FIRST VIEWPORT:** Slim ink header; the question at about 60px on the left, four white answers below it, an ink "Lock in B for the team" button under them; a narrow right column with the overlapping circles, team names, status, small scores and time.
- **FORM:** Modern-maths primer, candidate 6 of 7 (assigned), seed:6f27a778fcd3a889.
- **FINISH:** "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
