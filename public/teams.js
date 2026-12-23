'use strict';
// Shared by the player screen, the big screen and the host panel: the two team
// circles, the team list, the answer cards, the win rule and the winner block.
/* eslint-disable no-unused-vars */
const teamsUi = (() => {
  const KEYS = ['A', 'B', 'C', 'D'];
  const $ = (id) => document.getElementById(id);
  const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function setText(id, text) {
    const node = $(id);
    if (node && node.textContent !== text) node.textContent = text;
  }

  // The real rule: reach the host's target AND be ahead, so level scores play on.
  function winRule(s) {
    return (
      'First to ' + plural(s.winScore, 'point') + ' wins. If tied, play on until one team leads.'
    );
  }

  // ---- First picks ---- how many had the right answer before the team talked.
  // It only counts, and never says why a team changed its mind. The server sends
  // `fewer` in place of a number that would show each person's result.
  function firstText({ right, of, missing, fewer }) {
    const rest = missing
      ? 'who picked had the right answer first.'
      : 'picked the right answer first.';
    const group = missing ? 'the ' + of : of;
    if (fewer) return 'Fewer than 2 of ' + group + ' ' + rest;
    if (right === 0) return 'Nobody picked the right answer first.';
    if (right < of) return right + ' of ' + group + ' ' + rest;
    return (of === 2 ? 'Both' : 'All ' + of) + ' ' + rest;
  }
  // For the team itself: how it went on. `locked` is false if it gave no answer.
  function firstStory(first, won, locked) {
    let then = 'After talking, the team got it right.';
    if (!locked) then = 'The team didn’t lock in an answer.';
    else if (!won && first.right === 0) then = 'The team didn’t find it this time.';
    else if (!won) then = 'The team chose a different one.';
    else if (first.right === first.of) then = 'The team locked it in.';
    return firstText(first) + ' ' + then;
  }
  // The same for narrow windows, beside the verdict, which says how it ended.
  function firstShort({ right, of }) {
    if (right === 0) return 'No first pick was right.';
    if (right === of) return (of === 2 ? 'Both' : 'All ' + of) + ' first picks were right.';
    return right + ' of ' + of + ' first picks ' + (right === 1 ? 'was' : 'were') + ' right.';
  }

  // One line per team that has one, for the host panel and the big screen.
  function firstLines(s, box) {
    const lines = ['A', 'B']
      .filter((t) => s && s.first && s.first[t])
      .map((t) => s.teams[t].name + ': ' + lower(firstText(s.first[t])));
    box.hidden = !lines.length;
    const same = lines.length === box.children.length;
    if (same && lines.every((line, i) => box.children[i].textContent === line)) return lines;
    box.replaceChildren(...lines.map((line) => el('p', '', line)));
    return lines;
  }
  const lower = (text) => text[0].toLowerCase() + text.slice(1);

  // q: null, or the question on screen: { revealed, votes, results }. Before the
  // reveal only s.votes is used, which says who has locked and never what.
  function renderTeams(s, q, team) {
    setText('timeWhat', s.step === 'think' ? 'Pick time' : 'Time left');
    const picks = {};
    ['A', 'B'].forEach((t) => {
      const pick = q && q.revealed ? q.votes[t] : null;
      picks[t] = typeof pick === 'number' ? KEYS[pick] : null;
    });
    // A shared answer belongs to both sets, so it goes in the overlap only.
    const same = !!picks.A && picks.A === picks.B;
    ['A', 'B'].forEach((t) => {
      const filled = !!q && (q.revealed ? !!picks[t] : s.votes[t]);
      let status = '';
      if (q && q.revealed) {
        const won = q.results[t] ? '+1\u00a0point' : '0\u00a0points';
        status = (picks[t] ? 'Answered ' + picks[t] : 'No answer') + ', ' + won;
      } else if (q && s.step === 'think') {
        const { picked, of, notAlone } = s.progress[t];
        status = of < 2 && !notAlone ? 'Team of one' : picked + ' of ' + of + ' picked';
      } else if (q) {
        status = filled ? 'Locked in' : 'Still talking';
      }
      setText('name' + t, s.teams[t].name + (t === team ? ' (you)' : ''));
      setText('status' + t, status);
      // On the player page. A player's own team has it beside the verdict.
      const first = q && q.revealed && t !== team && s.first && s.first[t];
      setText('first' + t, first ? firstText(first) : '');
      setText('pts' + t, String(s.teams[t].score));
      $('row' + t).classList.toggle('in', filled);
      if (!$('sets')) return;
      $('sets').classList.toggle(t.toLowerCase() + '-in', filled);
      $('pick' + t).toggleAttribute('hidden', !(q && q.revealed) || same);
      setText('key' + t, picks[t] || '–');
    });
    if (!$('sets')) return;
    $('sets').classList.toggle('same', same);
    setText('keyBoth', same ? picks.A : '');
  }

  // Winner in the team's colour and pattern, with the only copy of the score.
  // Redrawn only when it changes, so its one short animation plays once.
  function renderWinner(s, box, heading, team) {
    const { A, B } = s.teams;
    const w = s.winner && s.teams[s.winner];
    const l = s.winner && s.teams[s.winner === 'A' ? 'B' : 'A'];
    const n = (s.history || []).length;
    const key = JSON.stringify([s.winner, A, B, n, s.endedByHost, team]);
    if (box.dataset.key === key) return;
    box.dataset.key = key;

    const inner = el('div', 'winner-in');
    const label = !w ? 'Final result' : s.winner === team ? 'Your team wins' : 'Winner';
    const score = el('p', 'winner-score');
    score.append(
      el('b', '', w ? w.score + '–' + l.score : A.score + '–' + B.score),
      ' ' +
        (w ? 'against ' + l.name : A.name + ' and ' + B.name) +
        (n ? ', after ' + plural(n, 'question') : '')
    );
    inner.append(
      el('p', 'winner-label', label),
      el(heading, 'winner-name', w ? w.name : 'It’s a tie'),
      score
    );
    if (s.endedByHost) inner.append(el('p', 'winner-note', 'The host ended the match.'));
    const block = el('div', 'winner enter ' + (s.winner || 'tie'));
    block.onanimationend = () => block.classList.remove('enter');
    block.append(inner);
    box.replaceChildren(block);
  }

  // One answer card. After the reveal it says who chose it; before, it
  // marks the correct one only if q.correct is set (the host's "Show answer").
  function answer(s, q, opt, i) {
    const li = el('li', 'answer');
    li.append(el('span', 'key', KEYS[i]), el('span', 'txt', opt));
    const correct = i === q.correct;
    const tags = [];
    if (q.revealed) {
      const by = ['A', 'B'].filter((t) => q.votes[t] === i);
      li.classList.add(correct ? 'correct' : by.length ? 'wrong' : 'plain');
      if (correct) tags.push(['i-tick', 'Correct answer']);
      by.forEach((t) => tags.push([correct ? null : 'i-cross', s.teams[t].name + ' chose this']));
    } else if (correct) {
      li.classList.add('correct');
      tags.push(['i-tick', 'Correct answer']);
    }
    if (!tags.length) return li;
    const box = el('span', 'tags');
    tags.forEach(([icon, text]) => {
      const tag = el('span', 'tag');
      if (icon) tag.append(svgIcon(icon));
      tag.append(text);
      box.append(tag);
    });
    li.append(box);
    return li;
  }

  // Long code names (16 characters or more) may break where a reader would:
  // before a dot, a bracket or a capital, after an underscore, a slash or "(".
  // play.css adds the break marks, so the text stays as it is: for copying, and for
  // screen readers, which would read a <wbr> as a space.
  const LONG_WORD = /\S{16,}/g;
  function breakPoints(word) {
    return word
      .replace(/[(_/\-,:=](?=[\w[<])|(?=[.[<][\w.])|[a-z0-9](?=[A-Z])/g, (m, at) =>
        /\w/.test(word.slice(0, at + m.length)) ? m + '\n' : m
      )
      .split('\n');
  }
  function wrapCode(root) {
    const texts = [];
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) texts.push(walk.currentNode);
    texts.forEach((node) => {
      if (node.data.length < 16 || node.parentNode.closest('.code-word')) return;
      const out = document.createDocumentFragment();
      let from = 0;
      for (const m of node.data.matchAll(LONG_WORD)) {
        const parts = breakPoints(m[0]);
        if (parts.length < 2) continue;
        const word = el('span', 'code-word');
        word.append(...parts.map((part) => el('span', '', part)));
        out.append(node.data.slice(from, m.index), word);
        from = m.index + m[0].length;
      }
      if (!from) return;
      out.append(node.data.slice(from));
      node.replaceWith(out);
    });
  }

  function svgIcon(id) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(NS, 'use');
    use.setAttribute('href', '#' + id);
    svg.append(use);
    return svg;
  }

  return {
    renderTeams,
    renderWinner,
    answer,
    winRule,
    plural,
    wrapCode,
    firstText,
    firstLines,
    firstStory,
    firstShort
  };
})();
