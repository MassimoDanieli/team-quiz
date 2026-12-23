'use strict';
// With first picks on, nothing may fit worse than without them: every question,
// while people pick, while they talk and at the reveal. In Chrome. SKIPPED
// where it is missing. The checks are in helpers/first-picks-fit.js.

const { fitTests } = require('./helpers/first-picks-fit');

fitTests([
  [375, 667, false, 0],
  [375, 553, false, 5]
]);
