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

  // q: null, or the question on screen: { revealed, votes, results }. Before the
  // reveal only s.votes is used, which says who has locked and never what.
  function renderTeams(s, q, team) {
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
      } else if (q) {
        status = filled ? 'Locked in' : 'Still talking';
      }
      setText('name' + t, s.teams[t].name + (t === team ? ' (you)' : ''));
      setText('status' + t, status);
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

  return { renderTeams, renderWinner, answer, winRule, plural, wrapCode };
})();
