#!/usr/bin/env node

/* eslint-disable no-undef */

/**
 * Test-collection barrier: checks that every test file under tests/ is covered by a batch of each
 * runner that gates merges or pushes, and reports "batches cover N of M test files".
 *
 * The runners name their batch directories explicitly, in three places:
 *   - package.json `test:batch:N` scripts, chained by `test:batch` (`npm test`)
 *   - the `test` job matrix `suite[].path` in .github/workflows/main-ci.yml (CI)
 *   - TEST_BATCHES in scripts/run-tests-safe.cjs (the pre-push hook)
 * A test file that none of a runner's batches names never runs there, even though
 * `vitest run <its dir>` is green. Exits 1 when any runner leaves a test file uncovered.
 *
 * Usage: node scripts/test-batch-coverage.cjs [--root <repo root>]   (default: cwd)
 */

const fs = require('fs');
const path = require('path');

const RUNNERS = ['package.json test:batch', 'main-ci.yml test matrix', 'scripts/run-tests-safe.cjs'];

// vitest.config.ts and vitest.memory-safe.config.ts both include tests/**/*.test.js and tests/**/*.spec.js.
const TEST_FILE_PATTERN = /\.(test|spec)\.js$/;

/** Every test file vitest would collect under <root>/tests, as sorted repo-relative POSIX paths. */
function listTestFiles(root) {
  const found = [];
  const walk = (rel) => {
    for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue;
      const child = `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(child);
      else if (entry.isFile() && TEST_FILE_PATTERN.test(entry.name)) found.push(child);
    }
  };
  if (fs.existsSync(path.join(root, 'tests'))) walk('tests');
  return found.sort();
}

/**
 * Whether one batch entry selects a file. A directory entry selects every file beneath it; an entry
 * with `*` is a single-level glob as sh and bash expand it for package.json and CI (a `*` that starts
 * a name never matches a dotfile); anything else is one file. run-tests-safe's expandGlob is wider
 * (prefix before `*` plus the extension), so a file this counts as covered also runs there. This is
 * no wider than vitest's own substring filter, so a file counted as covered here is collected by vitest.
 */
function pathMatches(entry, file) {
  const normalised = entry.replace(/^\.\//, '');
  if (normalised.includes('*')) {
    const parts = normalised.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'));
    // A `*` at the start of a name (after `/` or at the very start) does not match a leading dot.
    const pattern = parts.reduce((acc, part, i) => {
      if (i === 0) return part;
      const startsName = acc === '' || acc.endsWith('/');
      return `${acc}${startsName ? '(?!\\.)' : ''}[^/]*${part}`;
    }, '');
    return new RegExp(`^${pattern}$`).test(file);
  }
  const dir = normalised.endsWith('/') ? normalised : `${normalised}/`;
  return file === normalised || file.startsWith(dir);
}

/**
 * @param {{name: string, paths: string[]}[]} batches
 * @param {string[]} files
 * @returns {{total: number, covered: number, uncovered: string[],
 *            unusedEntries: {batch: string, entry: string}[], perBatch: {name: string, files: number}[]}}
 */
function checkCoverage(batches, files) {
  const uncovered = files.filter((file) => !batches.some((b) => b.paths.some((entry) => pathMatches(entry, file))));
  const unusedEntries = [];
  const perBatch = batches.map((batch) => {
    for (const entry of batch.paths) {
      if (!files.some((file) => pathMatches(entry, file))) unusedEntries.push({ batch: batch.name, entry });
    }
    return { name: batch.name, files: files.filter((f) => batch.paths.some((e) => pathMatches(e, f))).length };
  });
  return { total: files.length, covered: files.length - uncovered.length, uncovered, unusedEntries, perBatch };
}

/** The positional path arguments of the `vitest run` in a shell command, up to the first option. */
function vitestPaths(command) {
  const match = command.match(/\bvitest run\s+(.*)$/);
  if (!match) return [];
  const paths = [];
  for (const token of match[1].trim().split(/\s+/)) {
    if (token.startsWith('-') || token === '&&' || token === '||' || token === ';') break;
    paths.push(token);
  }
  return paths;
}

/** The batches `npm test` runs: the test:batch:N scripts that `test:batch` chains, in order. */
function packageJsonBatches(pkg) {
  const scripts = pkg.scripts || {};
  const chained = [...String(scripts['test:batch'] || '').matchAll(/npm run (test:batch:\S+)/g)].map((m) => m[1]);
  return chained.map((name) => ({ name, paths: vitestPaths(String(scripts[name] || '')) }));
}

/** The batches of main-ci.yml's test job, from its parsed workflow document. */
function ciMatrixBatches(doc) {
  const suites = doc?.jobs?.test?.strategy?.matrix?.suite || [];
  return suites.map((suite) => ({ name: suite.name, paths: String(suite.path || '').trim().split(/\s+/).filter(Boolean) }));
}

/** Batches of every gating runner, keyed by the names in RUNNERS. */
function runnerBatches(root) {
  const { parse } = require('yaml');
  // The checked checkout's own pre-push batches, not this file's sibling (they differ under --root).
  // Required lazily: run-tests-safe.cjs requires this module at load time.
  const { TEST_BATCHES } = require(path.join(root, 'scripts', 'run-tests-safe.cjs'));
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const workflow = parse(fs.readFileSync(path.join(root, '.github/workflows/main-ci.yml'), 'utf8'));
  return {
    [RUNNERS[0]]: packageJsonBatches(pkg),
    [RUNNERS[1]]: ciMatrixBatches(workflow),
    [RUNNERS[2]]: TEST_BATCHES.map(({ name, paths }) => ({ name, paths })),
  };
}

/** The "batches cover N of M" line for one runner. */
function formatReport(runner, report) {
  const batches = report.perBatch.map((b) => `${b.name}: ${b.files}`).join(', ');
  return `${runner}: batches cover ${report.covered} of ${report.total} test files under tests/ (${batches})`;
}

function main(argv = process.argv.slice(2)) {
  const rootFlag = argv.indexOf('--root');
  const root = path.resolve(rootFlag >= 0 ? argv[rootFlag + 1] : process.cwd());
  const files = listTestFiles(root);
  const runners = runnerBatches(root);
  let ok = files.length > 0;
  if (!ok) console.error(`No test files found under ${path.join(root, 'tests')}`);
  for (const runner of RUNNERS) {
    const report = checkCoverage(runners[runner], files);
    console.log(formatReport(runner, report));
    for (const { batch, entry } of report.unusedEntries) {
      console.log(`  note: ${runner} batch "${batch}" entry ${entry} matches no test file`);
    }
    if (report.uncovered.length > 0) {
      ok = false;
      console.error(`${runner}: ${report.uncovered.length} test file(s) covered by no batch:`);
      for (const file of report.uncovered) console.error(`  ${file}`);
    }
  }
  if (!ok) {
    console.error('Add the directory to all three runners: package.json test:batch:N, the main-ci.yml test matrix');
    console.error('path, and TEST_BATCHES in scripts/run-tests-safe.cjs (tests/AGENTS.md). An untracked file');
    console.error('under tests/ counts too, since vitest collects it: delete or move a scratch file.');
  }
  return ok ? 0 : 1;
}

// Exported before the CLI runs: runnerBatches() requires run-tests-safe.cjs, which requires this module back.
module.exports = {
  RUNNERS,
  TEST_FILE_PATTERN,
  listTestFiles,
  pathMatches,
  checkCoverage,
  vitestPaths,
  packageJsonBatches,
  ciMatrixBatches,
  runnerBatches,
  formatReport,
  main,
};

if (require.main === module) {
  process.exit(main());
}
