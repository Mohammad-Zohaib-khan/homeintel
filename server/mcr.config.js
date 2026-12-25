import { readFileSync } from 'node:fs';

// A coverage run is a quality gate. Never skip database suites.
process.env.REQUIRE_DB = '1';
const minimum = { statements: 91, branches: 75, functions: 91, lines: 94 };

export default {
  outputDir: './coverage',
  entryFilter: '**/server/src/**/*.js',
  all: { dir: './src', filter: '**/*.js' },
  reports: ['json-summary', 'lcovonly'],
  onEnd() {
    // Gate the same executable lines that appear in the Istanbul JSON and LCOV reports.
    const { total } = JSON.parse(readFileSync('coverage/coverage-summary.json', 'utf8'));
    for (const [name, floor] of Object.entries(minimum)) {
      const metric = total[name];
      console.log(`${name} ${metric.pct}% (${metric.covered}/${metric.total}), minimum ${floor}%`);
      if (!metric.total || !(metric.pct >= floor)) process.exitCode = 1;
    }
  },
};
