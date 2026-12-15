# tests/

## Purpose

Vitest test suite for the MCP WordPress server: unit, integration, contract, security, and performance tests.

## Ownership

Owns `tests/`: `baseline/`, `bin/`, `cache/`, `client/`, `config/`, `contracts/`, `fixtures/`, `performance/`,
`property/`, `scripts/`, `security/`, `server/`, `tools/`, `unit/`, `utils/`. `logs/` and `pacts/` are gitignored
runtime output, not source.

**A new test directory runs only once it is added to a batch.** The four batches name their directories explicitly, in
three places that must agree: `package.json` `test:batch:*`, the `main-ci.yml` test matrix `path`, and
`scripts/run-tests-safe.cjs` (pre-push). `tests/scripts/` ran in none of them until 2026-10; `tests/unit/`,
`tests/property/` and `tests/contracts/` ran in none until 2026-11, when they were added to batch 4. The collection
barrier `scripts/test-batch-coverage.cjs` (first step of `test:batch`, CI's Quality Checks job, and `test:safe` before
it builds) prints "batches cover N of M test files" per runner and fails when a `*.test.js`/`*.spec.js` under `tests/`
is covered by no batch. `tests/scripts/test-batch-coverage.test.js` also requires every batch entry to match a file and
the three lists to stay identical, so add a directory to all three in the same change.

## Local Contracts

**Tests run against compiled output, not source**: every test file is `.test.js` (not `.test.ts`) because
`vitest.config.ts` aliases `@/*` to `./dist/*`. Run `npm run build` before running tests directly with `vitest` — most
`npm run test:*` scripts already chain `npm run build &&`.

**Four vitest configs, different purposes**:

- `vitest.config.ts` — default/full config; coverage thresholds `branches 40 / functions 45 / lines 50 / statements 50`
  (a floor, not the ~76% actual line coverage). Used by `test:coverage`, `test:batch:*`, `test:cache`, `test:security`,
  `test:performance`, `test:watch`, `test:ui`, and `test:ci` (with `CI=true`).
- `vitest.ci.config.ts` — CI-tuned: fixed thread pool, shorter timeouts, `bail: 1`, excludes flaky/heavy suites
  (`SecurityReviewer`, `ToolRegistry`, `regression-detection`, `tests/integration/**`). Used only by `test:ci:safe`.
- `vitest.memory-safe.config.ts` — strictest: sequential execution, coverage disabled, longer teardown timeouts.
  Excludes `ToolRegistry` and `SecurityReviewer` (plus `regression-detection` under `CI`). Used by `test:memory-config`
  and by `test:safe` (`scripts/run-tests-safe.cjs`), which the pre-push hook runs — so the pre-push suite runs fewer
  tests than `npm test`.
- `vitest.test.config.ts` — minimal manual/local debug config; not wired to any npm script.

**Contract testing**: `tests/contracts/provider-verification.test.js` runs Pact provider verification against `../pacts`
(gitignored, and nothing in the repo generates pact files). It runs only when `WORDPRESS_TEST_URL` is set **and**
`tests/pacts/` holds `*.json` pact files, and self-skips otherwise, locally as well as in CI. The old skip rule, keyed
on `CI`, failed every fresh clone and worktree once batch 4 started running `tests/contracts/` (a missing `tests/pacts/`
is a Pact FFI error), and passed vacuously wherever an empty `tests/pacts/` existed.

**HTTP mocks (nock 15)**: nock intercepts at the socket, so `fetch` gets what a real server would send. A reply function
receives the intercepted `Request` (headers from `request.headers`, the body from `await request.json()`; `this.req` and
the `(uri, body)` arguments are gone), and `replyWithError()` with a string or an `Error` reaches the client as
`TypeError("fetch failed")` with the error in `cause` (the object form `replyWithError({ code, message })` never
settles). Don't mock a hanging server with nock for a timeout test: when the client aborts a request nock still has in
flight, undici's socket teardown races the mock socket and throws an uncaught error (every time with `.delay()`,
intermittently with a reply that never settles). Stub `fetch` instead with a promise that rejects on the request's abort
signal (`hangingFetch` in `tests/client/api-upload-timeout.test.js`).

**`tests/vitest.setup.ts`** deliberately has no global `uncaughtException`/`unhandledRejection` handlers, so real async
bugs surface as failures instead of being silently swallowed — do not add them back.

**The `vite` override is held below 8.4 (`>=8.3.3 <8.4.0`)**: vitest runs the `dist/` modules through vite's transform,
and under vite 8.4.0 / rolldown 1.3.4 the last batch of `cache-stress.test.js` › "massive sequential writes" got slower,
so the test failed 1–3 runs in 10 (0 in 10 on vite 8.3.x; `dist/` is byte-identical under both). The assertion compares
one first batch with one last batch, so a single slow batch fails it. Lift the hold together with an assertion that
compares batch medians.

## Work Guidance

New tests mirror the `src/` structure they cover (e.g. `tests/tools/posts/` for `src/tools/posts/`). Mock the import
path as used by the module under test (`@/...` resolving to `dist/...`), not the `src/` path.

A test that spawns git drops every `GIT_*` variable from the child environment: the pre-push hook runs `test:safe`, and
a push from a linked worktree sets `GIT_DIR` (`tests/husky-pre-push.test.js`).

## Verification

```bash
npm run build && npm test          # test:batch — the standard suite
npm run test:coverage              # with coverage report
npm run test:ci:safe               # CI-tuned config
```

## Child DOX Index

None.
