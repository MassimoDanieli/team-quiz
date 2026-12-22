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
    fontFamily: "Andika, Verdana, sans-serif"
    fontSize: "3.75rem"
    fontWeight: 700
    lineHeight: 1.18
  answer:
    fontFamily: "Andika, Verdana, sans-serif"
    fontSize: "1.875rem"
    fontWeight: 400
    lineHeight: 1.25
  body:
    fontFamily: "Andika, Verdana, sans-serif"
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

This system covers the player screen (`public/play.css`). The host, big screen, admin, guide and technical pages still use the earlier look in `public/style.css` until they are moved over.

**Key Characteristics:**
- The question is the largest thing on screen; score and time stay small.
- Flat and outlined, with no shadows for depth.
- Every state has a shape and words as well as a colour.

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
**The Team Colours Rule.** Blue and orange mean Team A and Team B. Never use them for buttons, links, selection or results.

**The Never Colour Alone Rule.** Hide the colour and every state must still be readable from its border, mark and words.

## Typography

**Display and Body Font:** Andika (Verdana fallback), self-hosted in `public/fonts`. It was drawn for people learning to read, so similar letters stay distinct.

### Hierarchy

| Window width | Question | Answers | Body |
|---|---|---|---|
| Under 40rem | 1.75rem | 1.25rem | 1.125rem |
| 40rem and up | 2.25rem | 1.5rem | 1.125rem |
| 68.75rem and up | 3.75rem | 1.875rem | 1.25rem |
| 106rem and up | 4.25rem | 2.75rem | 1.625rem |

Questions over 80 characters use 84% of the question size. After the reveal the question drops to 60%, so the explanation fits on screen.

## Layout

- Wide windows have two columns: the question side, and a 19.75rem team column (25rem on projectors). Narrow windows stack them in that order.
- Answers use one column. They go two by two only from 68.75rem and when all four are 40 characters or fewer.
- The lock button, with the clock or time warning, stays pinned to the bottom of windows at least 17rem tall, including phones held sideways.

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

### Buttons
Solid ink with white text. Unavailable buttons lose their fill and get a dashed outline, and stay focusable.

### Time warning
For the last 10 seconds, only while the team hasn't locked: a white box with a 4px ink outline, a clock and the seconds left, next to the lock button. It comes with one soft note that follows the sound setting. It never flashes.

### Inputs
White, 2px ink outline, label above, hint below. Errors use a 4px dashed red border and a written message.

### Team sets (signature)
A dashed, empty circle means still talking. A solid circle filled with the team's colour and pattern means locked in. At the reveal, the overlap shows the correct letter. The team list beside it always gives the same facts as text.

### Focus
A 4px ink outline with a gap; white inside the header.

## Do's and Don'ts

### Do:
- **Do** keep the question at least twice the size of the score and time labels on wide windows.
- **Do** announce live changes through the single polite `#live` region.
- **Do** update only what changed, so focus and selection survive each server update.

### Don't:
- **Don't** show which answer a team locked to anyone outside that team before the reveal.
- **Don't** use countdown drama, confetti or flashing.
- **Don't** put text directly on the dot or stripe patterns.
