# scripts/

## Purpose

Operational scripts: release/publishing, auth debugging, health checks, docs generation, CI/dev helpers. Flat directory,
70 files (`.js`/`.cjs`/`.sh`/`.py`/`.ts`/`.mjs`/`.php`).

## Ownership

Owns `scripts/`. Not all files here are load-bearing — see Local Contracts.

## Local Contracts

**npm-script-wired (the ones agents will actually invoke)**:

| npm script                                       | scripts file                                                                                       |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `fix:rest-auth`                                  | `fix-rest-api-auth.sh`                                                                             |
| `health`                                         | `health-check.js`                                                                                  |
| `security:scan`                                  | `security-audit-gate.js` (blocking production `npm audit` gate against `security-exceptions.json`) |
| `security:demo`                                  | `security-demo.js` (AI security-scanner demo — informational only, not a gate)                     |
| `test:auth`                                      | `test-auth.js`                                                                                     |
| `test:coverage:report`                           | `coverage-guardrail.js`                                                                            |
| `test:pre-push`                                  | `test-pre-push.sh`                                                                                 |
| `test:safe`                                      | `run-tests-safe.cjs`                                                                               |
| `test:tools`                                     | `test-all-tools-fixed.js`                                                                          |
| `docker:publish`                                 | `manual-docker-publish.sh`                                                                         |
| `docs:generate` / `docs:serve` / `docs:validate` | `generate-docs.js` / `serve-docs.js` / `validate-docs.js`                                          |
| `dxt:package:official`                           | `build-dxt-clean.cjs`                                                                              |
| `verify-claude`                                  | `verify-claude-integration.js`                                                                     |
| `check:ignore`                                   | `sync-ignore-files.js`                                                                             |

**Do not run without explicit user confirmation** — these mutate remote/shared state: `manual-docker-publish.sh` (pushes
to Docker Hub), `rollback-deployment.sh`, `cleanup-stale-security-configs.sh` (deletes GitHub code-scanning analyses via
`gh api`), `close-verification-issues.sh` (closes hardcoded GitHub issues), `fix-docker-publishing.sh` /
`fix-docker-releases.sh` (re-trigger release workflows), and `adjust-branch-protection.sh` /
`setup-branch-protection.sh` (modify branch protection).

**`adjust-branch-protection.sh` writes workflow `uses:` lines**: pin them as `.github/AGENTS.md` says (SHA resolved with
`gh api`, matching version comment). `tests/workflow-action-pins.test.js` checks only the form.

**Known scope leak**: several files (`mojibake-restore.py`, `neigong-mojibake-scan.py`, `mojibake-scan-dyhr.json`,
`mojibake-scan-neigong-v2.json`) are WordPress content-repair tooling for unrelated sites (neigong.net, dyhr.com), not
part of mcp-wordpress. Left in place — moving/deleting them is out of scope unless the user asks.

## Work Guidance

New operational scripts should be wired into `package.json` `scripts` if they're meant to be run regularly; ad hoc
one-off scripts don't need an npm alias but should still get a one-line comment stating their purpose.

## Verification

Mostly none beyond each script's own behavior — there is no test suite for `scripts/` as a whole. Exceptions:

- `run-tests-safe.cjs` (what the pre-push hook runs) has regression tests in `tests/bin/run-tests-safe.test.js` covering
  its vitest-summary parsing (plain and ANSI-coloured output) and its batch pass/fail rules. Change the parser only
  together with those fixtures — a parser that silently matches nothing makes every batch report 0 tests.
- `test-batch-coverage.cjs` (the collection barrier; run by `test:batch`, CI's Quality Checks job and
  `run-tests-safe.cjs`) reads the batch lists from `package.json`, `main-ci.yml` and `run-tests-safe.cjs`'s
  `TEST_BATCHES`; its meta-test is `tests/scripts/test-batch-coverage.test.js`. A new batch syntax (an entry that is
  neither a directory, a file nor a single-level `*` glob) needs `pathMatches` and that test changed together.
- `security-audit-gate.js` has tests in `tests/scripts/security-audit-gate.test.js`, which run the real script against a
  fake `npm` on `PATH`. When `npm audit` itself fails (a registry outage), the gate retries once. A report with findings
  is never retried. `--fetch-timeout` is bounded so that both attempts fit inside the Quality Checks job's
  `timeout-minutes`, and a test checks that budget against `main-ci.yml`. Raise the job timeout before raising the fetch
  timeout or the attempt count.

## Child DOX Index

None.
