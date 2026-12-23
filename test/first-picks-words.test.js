'use strict';
// Every version of the first-picks line. It counts and never blames: when the team
// ended worse than it began, the line doesn't bring up the talking at all.

const { test, describe } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const file = path.join(__dirname, '..', 'public', 'teams.js');
const { firstText, firstStory, firstShort } = vm.runInNewContext(
  fs.readFileSync(file, 'utf8') + '; teamsUi',
  {}
);
const line = (right, of, missing = false) => ({ right, of, missing });

describe('the first-picks line', () => {
  test('for the team itself, in wide windows', () => {
    const RIGHT = [true, true];
    const WRONG = [false, true];
    const NONE = [false, false];
    for (const [first, [won, locked], text] of [
      [
        line(2, 5),
        RIGHT,
        '2 of 5 picked the right answer first. After talking, the team got it right.'
      ],
      [
        line(0, 5),
        RIGHT,
        'Nobody picked the right answer first. After talking, the team got it right.'
      ],
      [line(5, 5), RIGHT, 'All 5 picked the right answer first. The team locked it in.'],
      [line(2, 2), RIGHT, 'Both picked the right answer first. The team locked it in.'],
      [line(4, 5), WRONG, '4 of 5 picked the right answer first. The team chose a different one.'],
      [line(5, 5), WRONG, 'All 5 picked the right answer first. The team chose a different one.'],
      [
        line(0, 5),
        WRONG,
        'Nobody picked the right answer first. The team didn’t find it this time.'
      ],
      [
        line(2, 5),
        NONE,
        '2 of 5 picked the right answer first. The team didn’t lock in an answer.'
      ],
      [
        line(0, 5),
        NONE,
        'Nobody picked the right answer first. The team didn’t lock in an answer.'
      ],
      [
        line(2, 4, true),
        RIGHT,
        '2 of the 4 who picked had the right answer first. After talking, the team got it right.'
      ],
      [
        line(4, 4, true),
        RIGHT,
        'All 4 who picked had the right answer first. The team locked it in.'
      ],
      [
        line(2, 2, true),
        WRONG,
        'Both who picked had the right answer first. The team chose a different one.'
      ]
    ])
      assert.strictEqual(firstStory(first, won, locked), text);
  });

  test('for the team itself, in narrow windows, beside the verdict', () => {
    assert.strictEqual(firstShort(line(0, 5)), 'No first pick was right.');
    assert.strictEqual(firstShort(line(1, 5)), '1 of 5 first picks was right.');
    assert.strictEqual(firstShort(line(4, 5)), '4 of 5 first picks were right.');
    assert.strictEqual(firstShort(line(5, 5)), 'All 5 first picks were right.');
    assert.strictEqual(firstShort(line(2, 2)), 'Both first picks were right.');
  });

  test('for the other team, the host and the big screen', () => {
    const fewer = (of, missing) => firstText({ fewer: true, of, missing });
    assert.strictEqual(fewer(5, false), 'Fewer than 2 of 5 picked the right answer first.');
    assert.strictEqual(
      fewer(4, true),
      'Fewer than 2 of the 4 who picked had the right answer first.'
    );
    assert.strictEqual(firstText(line(3, 5)), '3 of 5 picked the right answer first.');
    assert.strictEqual(
      firstText(line(3, 4, true)),
      '3 of the 4 who picked had the right answer first.'
    );
    assert.strictEqual(firstText(line(5, 5)), 'All 5 picked the right answer first.');
  });

  test('never blames the talking or anyone in the team', () => {
    for (let of = 2; of <= 8; of++)
      for (let right = 0; right <= of; right++)
        for (const missing of [false, true])
          for (const locked of [false, true]) {
            const text = firstStory(line(right, of, missing), false, locked);
            assert.doesNotMatch(
              text,
              /talk|discuss|but|instead|persua|convinc|mis|wrong|lost/i,
              text
            );
          }
  });
});
