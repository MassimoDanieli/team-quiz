'use strict';
// With first picks on, nothing may fit worse than without them: every question,
// while people pick, while they talk and at the reveal. In Chrome. SKIPPED
// where it is missing. The checks are in helpers/first-picks-fit.js.

const { fitTests } = require('./helpers/first-picks-fit');

fitTests([
  [1280, 720, true, 0],
  [1366, 768, true, 0],
  [1440, 800, true, 0]
]);
