# .github/

## Purpose

CI/CD workflows, Dependabot configuration and repository automation.

## Ownership

Owns `.github/`. `release.config.js`, `Dockerfile` and `package.json` stay with the root AGENTS.md.

## Local Contracts

- **Workflows are self-contained, not thin callers of `docdyhr/.github`**: the shared library has no matching reusable
  workflows for this stack, so `/repo-audit`'s P1 for them is expected and accepted. The exception,
  `dependabot-auto-merge.yml`, calls the org workflow at a pinned SHA: change the auto-merge policy in `docdyhr/.github`
  and repin here.
- **Every `uses:` naming another repository is pinned to a full commit SHA with its version as a trailing comment**,
  also in composite actions and in `scripts/adjust-branch-protection.sh`'s templates (bumped by hand). Resolve a pin
  with `gh api repos/<owner>/<repo>/commits/<tag> --jq .sha`, never by hand, and comment the most specific `vX.Y.Z` on
  that commit. A `docker://` action pins an image digest (`docker://image@sha256:<64 hex>`) instead; a local `./` action
  needs no pin. A new composite action under `.github/actions/` needs its directory in Dependabot's `github-actions`
  entry.
- **No `pull_request_target`**: GitHub restricts it on public repositories, and the run ends in `startup_failure` with
  no job and no log.
- **`release.yml` runs one release at a time per ref and never cancels a running one**: a `cancelled` release run is a
  superseded pending run, not a failure, and so is a run whose release-commit push fails non-fast-forward because a
  merge landed mid-run (the queued run releases both). `docker-build` and `dxt-package` build from the `v<version>` tag,
  not `github.sha`, because only the tag has the version bump. The changelog and git plugins come from `extra_plugins`
  at pinned versions, which must match the lockfile after a Dependabot bump.
- **`release.yml`'s `docker-build` runs each platform on a native runner**: never reintroduce `setup-qemu-action` or a
  multi-platform `platforms:` list there (emulated arm64 crashes in `npm ci`). Re-run a failed build with
  `gh run rerun <run-id> --failed` while the other platform's artifact lasts (30 days). No PR run reaches these jobs.
- **Claude workflows** (`claude.yml`, `claude-code-review.yml`) use `CLAUDE_CODE_OAUTH_TOKEN` (subscription billing;
  rotate yearly with `claude setup-token`, then `gh secret set CLAUDE_CODE_OAUTH_TOKEN --repo docdyhr/mcp-wordpress`).
  Never add `anthropic_api_key` or an `ANTHROPIC_API_KEY` env: it outranks the token and silently resumes API billing. A
  rejected token shows only as `is_error: true`, `total_cost_usd: 0` and about 200 ms; re-run with debug logging. A PR
  cannot exercise its own edits to these workflows (the action skips and the check is green), so verify after merge.
- **`claude-code-review.yml` keeps `track_progress: true` and `use_sticky_comment: true`**: without tag mode the review
  posts nothing. Tag mode grants edit, commit and push tools, so `claude_args` denies them and comments are read only
  from `docdyhr` (`include_comments_by_actor`). The sticky comment can overwrite an earlier top-level `@claude` answer.
- **`dependabot.yml` fails as a whole**: one invalid value and GitHub silently keeps the last valid file. After merging
  an edit, check the `.github/dependabot.yml` check run on the merge commit (a PR head never gets one). Keep
  `target-branch` unset, an `applies-to: "security-updates"` group per ecosystem, and no entry-level `security` label.
  Prefixes: npm production `fix` (so the Docker image and DXT bundle get it), npm development and docker `chore`,
  github-actions `ci`. `typescript` (once `@typescript-eslint` accepts the major) and the Docker `node` major (with
  `engines` and the CI matrix) are bumped by hand. `@vitest/*` stays in the `development-dependencies` group with
  `vitest`.

## Work Guidance

## Verification

`npm run test:batch:4` runs the guards: `workflow-action-pins`, `workflow-triggers`, `release-docker-native`,
`release-plugin-pins` and `dependabot-config` (`tests/*.test.js`), and `tests/scripts/test-batch-coverage.test.js`,
which keeps the `main-ci.yml` test matrix `path` lists identical to `package.json`'s batches and covering every test
file (the Quality Checks job runs the coverage part, `node scripts/test-batch-coverage.cjs`; the identical-lists check
is the meta-test's alone). `docker-modern.yml`'s pull_request job resolves the `Dockerfile` base pin against the
registry.

## Child DOX Index

None.
