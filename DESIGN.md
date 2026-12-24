---
name: Team Quiz
description: Calm, legible team quiz drawn like a 1970s modern-maths primer
colors:
  primer-green: "#e3f1e7"
  board-ink: "#12302a"
  board-ink-hover: "#1f4a41"
  paper: "#ffffff"
  quiet-rule: "#7fa393"
  answer-green: "#c4e6cf"
  error-red: "#a3261b"
  error-tint: "#fbe9e6"
  team-a-blue: "#2450b8"
  team-b-orange: "#f07a2b"
typography:
  question:
    fontFamily: "Andika, 'Andika Fallback', Verdana, sans-serif"
    fontSize: "3.75rem"
    fontWeight: 700
    lineHeight: 1.18
  answer:
    fontFamily: "Andika, 'Andika Fallback', Verdana, sans-serif"
    fontSize: "1.875rem"
    fontWeight: 400
    lineHeight: 1.25
  body:
    fontFamily: "Andika, 'Andika Fallback', Verdana, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  field: "0.625rem"
  block: "0.75rem"
  pill: "2em"
components:
  button-primary:
    backgroundColor: "{colors.board-ink}"
    textColor: "{colors.paper}"
    typography: "{typography.answer}"
    rounded: "{rounded.block}"
  button-primary-hover:
    backgroundColor: "{colors.board-ink-hover}"
  answer:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.board-ink}"
    typography: "{typography.answer}"
    rounded: "{rounded.block}"
  answer-locked:
    backgroundColor: "{colors.board-ink}"
    textColor: "{colors.paper}"
  answer-correct:
    backgroundColor: "{colors.answer-green}"
  answer-wrong:
    backgroundColor: "{colors.error-tint}"
---

# Design System: Team Quiz

## Overview

**Creative North Star: "The Modern-Maths Primer"**

Two teams are two sets. Each circle closes when its team commits, and the answer appears where they overlap. Everything else is quiet: flat colour, ink outlines, large schoolbook lettering and plenty of room to read and talk.

This system covers the player screen (`public/play.css`), and on top of it the big screen (`public/spectate.css`) and the host panel (`public/host.css`). The super-admin page reuses the host panel's styles. The guide and technical overview use `public/docs.css`: one column of text, sections separated by ink rules, numbered steps in the same circles as the answer letters.

**Key Characteristics:**
- The question is the largest thing on screen; score and time stay small.
- Flat and outlined, with no shadows for depth.
- Every state has a shape and words as well as a colour.

## Looks

The host picks how the players' pages and the big screen look: **Maths primer** (the default, and what this document describes), **Road sign** or **Plain**. The host panel, the join form and every other page are always Maths primer.

A look is one block of values in `public/play.css` (`[data-look='road-sign']`), and `public/look.js` puts its name on the page once its font is there. It may change colours, lettering, borders and team patterns. It never changes the layout, the wording or what anything does. A look chosen during a reveal comes with the next question: nothing moves while people read. Its own rules are only the thin border of Road sign and the white card of Plain, and neither takes any room.

| | Maths primer | Road sign | Plain |
|---|---|---|---|
| Page | pale green | deep green (#14472f), thin white border | pale grey-blue (#edf0f7), white card |
| Lettering | Andika | Overpass, answers in bold | Inter |
| Letters | circles | yellow squares, dark once revealed | circles |
| Selected | dark inner outline, filled letter | yellow, dark outline and letter square | pale blue, blue outline, filled letter |
| Locked | dark green | near-black, yellow outline | dark blue |
| Main button | dark green | yellow (#ffd02e) | blue (#2a4fd6) |
| Team A | blue, white dots | sky blue (#7cc7ff), dark dots | plum (#9c2a86), white dots |
| Team B | orange, dark stripes | orange (#ff9340), dark stripes | amber (#f2a51f), dark stripes |

- In every look: two overlapping circles, a padlock when locked, a double border and a tick for correct, a dashed red border and a cross for wrong.
- **Yellow in Road sign** means "selected" or "press here". Nothing on a revealed answer is yellow.
- **The scrollbar** has a track of its own colour. In Road sign it is near-black, darker than the page.
- Our fonts are called `Quiz Andika`, `Quiz Overpass` and `Quiz Inter` in the styles. With their real names, a copy installed on the computer would count as loaded, and the page would be fitted too early.
- White panels carry their own ink: inside them `--ink` is `--on-paper`, so text and borders follow. Use `--page-ink` only for what is straight on the page.
- A new look needs a name in `src/validation.js`, a block of values, a font in `public/look.js`, a choice in the host panel, and the same tests as the others (`test/look-*.test.js`).

## Colors

A pale green page with dark green ink, and two bright colours reserved for the teams.

### Primary
- **Board Ink** (#12302a): text, outlines, header, selection and the main button.

### Secondary
- **Team A Blue** (#2450b8) and **Team B Orange** (#f07a2b): team shapes only, always with their pattern. Blue has white dots; orange has ink stripes.

### Neutral
- **Primer Green** (#e3f1e7): the page.
- **Paper** (#ffffff): answers, inputs and the explanation.
- **Quiet Rule** (#7fa393): outlines of answers nobody chose, after the reveal.
- **Answer Green** (#c4e6cf): the correct answer.
- **Error Red** (#a3261b) on **Error Tint** (#fbe9e6): wrong answers and errors.

### Named Rules
**The Team Colours Rule.** Each look has two team colours, and they mean Team A and Team B only. Never use them for buttons, links, selection or results. Team A always has dots and Team B always has stripes.

**The Never Colour Alone Rule.** Hide the colour and every state must still be readable from its border, mark and words.

**The Still Bar Rule.** The top bar has one height, type size and set of positions on every page, signed in or not. The current page gets an underline and nothing else. In a game it shows game details in the same space. It is one line everywhere: phones use shorter words and a sound icon, and in a game the name Team Quiz makes room for the code and the team. It has only the links people need to play or host; Technical overview and Admin are in the footer, which is the same on every page and hidden during a game. It is defined once, in `public/play.css`; only the big screen has its own. It always reaches the scrollbar: every page keeps one, with a Quiet Rule track so it never looks like an empty strip. The big screen has none and fills the window.

## Typography

**Display and Body Font:** Andika, self-hosted in `public/fonts` and preloaded. Until it arrives, "Andika Fallback" stands in: Arial scaled to the same widths and heights, so text does not jump. The other looks have their own font and stand-in, downloaded only when that look is used. Andika was drawn for people learning to read, so similar letters stay distinct.

### Hierarchy

| Window width | Question | Answers | Body |
|---|---|---|---|
| Under 40rem | 1.75rem | 1.25rem | 1.125rem |
| 40rem and up | 2.25rem | 1.5rem | 1.125rem |
| 68.75rem and up | 3.75rem | 1.875rem | 1.25rem |
| 106rem and up | 4.25rem | 2.75rem | 1.625rem |

These are the largest sizes. When a question would not fit the window, the player screen first tightens the spacing (to 40%), then shrinks question and answers together. Answers never go below 1rem and the question never below 1.25rem. The size is chosen once per question, with room for the tallest lock bar, so the time warning moves nothing.

Questions over 80 characters use 84% of the question size. After the reveal the question drops to 60%, and the same two steps make room for the verdict and the explanation (never below 1rem).

## Layout

- Wide windows have two columns: the question side, and a 19.75rem team column (25rem on projectors). Narrow windows stack them in that order.
- Answers use one column. They go two by two only from 68.75rem and when all four are 40 characters or fewer.
- Question, four answers, clock and lock button are on screen together, without scrolling, for every question at 1280x720, 1366x768, 1440x800, 960x720 and 390x844 (`test/fit.test.js`).
- The lock button, with the clock or time warning, stays pinned to the bottom of windows at least 17rem tall, including phones held sideways.

- No page scrolls sideways. Code names of 16 characters or more go to a new line whole, and break before a dot, a bracket or a capital, or after an underscore or a slash, only when they are longer than the line.
- Every new phase starts with its important part on screen: lobby, team, question, verdict, final result. Updates within a phase never move the page.
- At the reveal, the question, the answers, the verdict and the explanation are on screen together wherever they fit. Where they don't, the page scrolls past the question but never past the correct answer, and "Explanation below" leads to the rest (`test/reveal.test.js`).
- First picks must fit as well as the game without them (`test/first-picks-fit-*.test.js`). Under 68.75rem the step or the counts take the place of the topic line ("Q3 · First picks: A 1, B 2, C 0, D 1"), with as much of "Question 3" as fits on that one line. The line at the reveal sits beside the verdict, and the topic line, with the question number, goes only if the reveal wouldn't fit with it. At 375x667 that happens for a few questions, and is accepted: at the smallest text, Java & DevOps Core q100 needs 678px with the line and 651px without, and Observability q022 needs 701px and 674px, so that one scrolls past the question either way. The explanation matters more there than the number. From 68.75rem the counts are beside the answers, and the topic line starts with the step: "First picks", then "Team answer". Each step starts at the top with nothing selected.
- The signature is the quietest thing on a page: footer text, right end, own line on phones, hidden while a question is open. On the big screen it shows only with the final result.

### Big screen
- The page is one slide that never scrolls. Every size is a multiple of `--u`, 1% of a 16:9 slide's width, so a 1280x720 share and a 1920x1080 projector show the same picture.
- `--fit` scales the question side from 1.25 down to 0.5 and takes the largest size that fits. Name lists too long even at 0.5 end in "and 12 more".
- The team column keeps a fixed size: names at 1.8u, score and clock at 3.6u. Long team names shrink the circles, never the score or clock.
- Under 60rem wide or 30rem tall (small or zoomed-in windows) it stacks and scrolls like the player screen.
- With first picks on, the team column shows who is ready ("3 of 5 picked"). The lines at the reveal go on the question side, below the explanation, because the team column can't grow.
- After the match the recap shows one question at a time, with buttons or the arrow keys.

### Host panel
- Denser: body 1rem, question 1.5rem, answers 1.0625rem. From 64rem wide, the running match is on the left and the settings are on the right.
- One main button per phase, always in the same place: Draw teams, Start game, Next question, Play again. During a question it is an outlined "Reveal now", because the answer normally shows by itself, and it asks first if a team is still talking. It ignores clicks for 0.7 seconds after a phase change, so a late click can't skip a step.
- While people pick alone, the main button is an outlined "Start discussion", with a smaller "Reveal now…" beside it that always asks first.
- The correct answer stays hidden behind "Show answer" on every new question, so the window can be shared in a call.
- Actions that end or erase something sit in their own dashed red block, end in "…", and ask for confirmation beside the button, with the focus on Cancel.

## Elevation & Depth

Flat. Depth comes from outlines and fills, never from shadows.

## Shapes

Circles carry identity: team sets, answer letters and lobby names. Blocks have gentle corners (0.75rem). Outlines are 2px ink. Dashed means open, unavailable or wrong; solid means settled; double means correct.

## Components

### Answers
- **Open:** white, 2px ink outline, letter in a circle. Built on native radio buttons.
- **Selected:** 4px inner outline and a filled letter.
- **Locked:** solid ink, white text, padlock, "Your team's answer".
- **Correct:** green, double ink border, tick, "Correct answer".
- **Wrong:** pale red, dashed red border, cross, and who chose it.

### First picks
How many chose each answer, in words and never as a bar, a percentage or a name. All counts look the same, so none reads as the winner. The line at the reveal only counts: it never says or suggests why a team changed its mind.

### Buttons
Solid ink with white text. Unavailable buttons lose their fill and get a dashed outline, and stay focusable.

### More answers below
A small white button with a down arrow, inside the lock bar, shown only while the bar hides part of an answer (small phones, mostly held sideways). It takes the place of the hint, so the bar doesn't grow and nothing moves. Pressing it scrolls down and puts the focus on the first hidden answer, without selecting it. Once the player has scrolled to the last answer it stays away until the next question.

### Time warning
For the last 10 seconds, only while the team hasn't locked: a white box with a 4px ink outline, a clock and the seconds left, next to the lock button. It comes with one soft note that follows the sound setting. It never flashes. It takes the hint's place, so it repeats what the hint warned about: a small team, or a pick that wasn't saved in time.

On the big screen the same moment is quieter: the clock gets an outlined white box, with no sound.

### Inputs
White, 2px ink outline, label above, hint below. Errors use a 4px dashed red border and a written message.

### Team sets (signature)
The outline is always in the team's colour, with an ink edge so orange stands out from the green. Dashed and empty means still talking; solid and filled with the pattern means locked in. At the reveal each team's letter sits on a white disc in its own part, or a dash if it gave no answer. When both teams chose the same answer, its letter appears once, in the overlap. The team list beside it always gives the same facts as text.

### Winner
A block of the winning team's colour and pattern around a white panel with the name and the score, which appears nowhere else on that screen. A tie shows both patterns. It opens once in 0.6 seconds, or at once with reduced motion.

### Focus
A 4px ink outline with a gap; white inside the header.

## Do's and Don'ts

### Do:
- **Do** keep the question at least twice the size of the score and time labels on wide windows.
- **Do** announce live changes through the single polite `#live` region.
- **Do** update only what changed, so focus and selection survive each server update.

### Don't:
- **Don't** show who picked what, or anything it can be worked out from without saying so.
- **Don't** show which answer a team locked to anyone outside that team before the reveal.
- **Don't** use countdown drama, confetti or flashing.
- **Don't** put text directly on the dot or stripe patterns.
