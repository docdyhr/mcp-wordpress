# mcp-wordpress

MCP (Model Context Protocol) Server for WordPress. TypeScript ESM, 73 WordPress tools across 12 categories, exposed over
the MCP SDK to any MCP-compatible client.

## Quick Start

```bash
npm run build               # cross-platform clean + tsc && tsc-alias — required before most test/CLI scripts (tests run against dist/)
npm test                   # Run tests (npm run test:batch)
npm run dev                # Build + run with DEBUG=true
npm run health              # System check (scripts/health-check.js)
npm run fix:rest-auth      # Fix WordPress 401 errors (scripts/fix-rest-api-auth.sh)
npm run lint                # eslint src/ tests/
npm run typecheck           # tsc --noEmit
npm run security:scan       # blocking production npm-audit gate (scripts/security-audit-gate.js) against security-exceptions.json
npm run security:demo       # AI security-scanner demo (scripts/security-demo.js) — informational only, not a gate
```

## Architecture

**Core**: MCP Server (`src/index.ts`) registers 73 WordPress tools via `src/server/ToolRegistry.ts`. **Client**:
`src/client/api.ts` (`WordPressClient`) composes per-resource operation classes (`src/client/operations/`) via
constructor injection; App Passwords, JWT, Basic, and API Key are configurable via `.env`/`mcp-wordpress.config.json` —
Cookie auth is also implemented but is client/programmatic-only (see Authentication below). **Tools**: Posts(6) Pages(6)
Media(5) Users(6) Comments(7) Taxonomies(10) Site(3) Auth(6) Cache(4) Performance(6) SEO(11) System(3) = 73. **Key
files**: `src/client/api.ts`, `src/server/ToolRegistry.ts`, `src/tools/`, `src/config/ServerConfiguration.ts`,
`src/utils/logger.ts`.

Full per-directory contracts live in the Child DOX Index below — read the applicable child doc before editing.

## Configuration

**Multi-Site** (`mcp-wordpress.config.json`, gitignored — never commit real credentials):

```json
{
  "sites": [
    {
      "id": "site1",
      "name": "Site 1",
      "config": {
        "WORDPRESS_SITE_URL": "https://site.com",
        "WORDPRESS_USERNAME": "user",
        "WORDPRESS_APP_PASSWORD": "xxxx xxxx xxxx xxxx"
      }
    }
  ]
}
```

**Single-Site** (`.env`):

```bash
WORDPRESS_SITE_URL=https://site.com
WORDPRESS_USERNAME=user
WORDPRESS_APP_PASSWORD=xxxx xxxx xxxx xxxx
```

Schema lives in `src/config/ConfigurationSchema.ts` (Zod); `src/config/ServerConfiguration.ts` decides single- vs
multi-site mode and fails startup loudly on invalid config (no silent fallback).

## Authentication

**Configurable methods** (`.env`/`mcp-wordpress.config.json`): App Passwords (recommended), JWT, Basic, API Key. Cookie
auth is implemented in the client but is client/programmatic-only — `ConfigurationSchema` rejects it as a configured
method, so it isn't available via `.env` or the multi-site config file.

**401 Fix**: `npm run fix:rest-auth` or add to `.htaccess`:

```apache
RewriteCond %{HTTP:Authorization} ^(.*)
RewriteRule .* - [e=HTTP_AUTHORIZATION:%1]
```

## Troubleshooting

- WordPress 401: `npm run fix:rest-auth`
- Debug logging: `DEBUG=true npm run dev`
- Cache issues: `rm -rf cache/`
- TypeScript: use `| undefined` for optional properties
- ESLint: use `_` prefix for unused variables
- Zed dotenv diagnostics: environment templates suppress ShellCheck `SC2034`, which is inapplicable to externally
  consumed variables

## CI/CD Pipeline

Conventional commits trigger semantic-release versioning (`docs`, `style`, `test`, `build`, `ci`, `chore` do **not** cut
a release — see `release.config.js`). Publishing: NPM + Docker Hub + DXT packaging. Node versions tested: 22, 24 (LTS).
Quality gates: all tests pass, security scans clean.

**`release.yml` runs one release at a time per ref** (`concurrency: release-<ref>`, `cancel-in-progress: false`).
Releasing merges made a minute apart otherwise overlap, and their semantic-release runs race for the same version. A
running release is never cancelled; a newer push replaces an older pending run, and the newer commit descends from the
cancelled one, so its release includes those commits. A `cancelled` release run is therefore expected, not a failure.
One window remains: a merge that lands while a run is between its up-to-date check and its release-commit push makes
that push non-fast-forward, so the run fails before publishing and the queued run releases everything. Both
`docker-build` and `dxt-package` build from the `v<version>` tag, not `github.sha`, because only the tag carries the
release commit's `package.json` version bump.

**Each Docker platform builds on a native runner**: `docker-build` is a matrix of two jobs, linux/amd64 on
`ubuntu-latest` and linux/arm64 on `ubuntu-24.04-arm`. Do not reintroduce `setup-qemu-action` or a multi-platform
`platforms:` list: emulated arm64 builds crash in `npm ci`. Each build writes an OCI archive with its attestations and
uploads it as the `docker-image-<slug>` artifact; nothing is pushed from a build job. `docker-publish` copies both
archives into its local scan registry with `skopeo copy --all --preserve-digests`, merges them into one tag with
`docker buildx imagetools create`, scans each platform with Trivy and only then promotes. A failed build is re-run with
`gh run rerun <run-id> --failed`, which rebuilds only the failed platform while the other's artifact lasts (30 days).
`tests/release-docker-native.test.js` guards this shape, since no PR CI run reaches these jobs.

**`engines.node` (`>=22.22.2`) follows the dev tooling, not the server**: lint-staged 17, nock 15, the semantic-release
changelog and git plugins, and markdownlint-cli (through `ini` 7) need it. Those plugins and `ini` 7 also reject Node 23
and 24.0 to 24.14, which the range admits; CI runs current 22 and 24. Before a major dev-tool bump, compare its
`engines` with this floor. Raising it changes `package.json`, `PRODUCTION.md`, both CONTRIBUTING files and the Node
mentions under `docs/` together. `release.yml` installs `@semantic-release/changelog` and `@semantic-release/git`
through `extra_plugins` at pinned versions, so a release runs those, not `package.json`'s. Dependabot bumps only
`package.json` and the lockfile; `tests/release-plugin-pins.test.js` fails until the pins match the lockfile.

**Workflow architecture (known audit deviation)**: all `.github/workflows/` files are intentionally self-contained
inline definitions, not thin callers to `docdyhr/.github` — the shared library has no matching reusable workflows for
this stack. `main-ci.yml` (4-suite × Node-version matrix), `wordpress-compatibility.yml` (live WordPress API tests),
`release.yml` (DXT + Docker Hub + npm in one pipeline), `docker-modern.yml`, `dependency-review.yml` are all
project-specific by design. `/repo-audit` flags these as P1 — expected and accepted. One exception:
`dependabot-auto-merge.yml` is a thin caller of the org's reusable `dependabot-auto-merge.yml`, pinned to the
`docdyhr/.github` `v1.1.0` commit SHA, so the Dependabot auto-merge policy is owned there, not here.

- Patch updates, and minor updates of development dependencies, get `gh pr merge --auto` once the required checks pass.
- Majors get the `needs-human` label.
- Everything else waits for review.
- It never approves.

Change the policy in `docdyhr/.github` and repin here (Dependabot's github-actions updates bump the SHA and comment
together).

**Every `uses:` that names another repository is pinned to a full commit SHA**, with its version as a trailing comment
on the same line (`uses: docker/setup-buildx-action@<40-hex sha> # v4.4.1`), in every workflow, any composite action
under `.github/` and any script that writes a workflow (`scripts/adjust-branch-protection.sh`). Two forms are exempt
because they cannot take a SHA: a local action (`uses: ./path`) runs this checkout's own code, and a Docker action
(`uses: docker://image`) is pinned by image digest instead (`docker://image@sha256:<64 hex>`). A tag can be moved to new
code that then runs with this repo's token and secrets; a SHA cannot. Resolve a new pin with
`gh api repos/<owner>/<repo>/commits/<tag> --jq .sha`, never by hand, and write the most specific `vX.Y.Z` tag on that
commit in the comment. Dependabot's `github-actions` entry (`directory: "/"`, which covers `.github/workflows/`) bumps
the SHA and the comment together. A composite action added under `.github/actions/` needs its directory added to that
entry (`directories:`), or its pins go stale; Dependabot does not see the script's templates, so bump those by hand.
`tests/workflow-action-pins.test.js` (batch 4) fails on any tag, branch, missing or malformed version comment, or
flow-style `uses:`; it does not check that the comment names the pinned commit's version.

**The Dockerfile's base image is pinned the same way**: both `FROM` lines name a full Node version tag plus the digest
of that tag's multi-platform image index (`node:22.23.5-alpine@sha256:<64 hex>`). Take the digest from the top-level
`Digest` of `docker buildx imagetools inspect node:<tag>`, never from one platform's manifest, which would hand the
other platform's build the wrong architecture. Keep the full version tag: each Dependabot `docker` PR then names the
Node patch or minor it moves to, tag and digest together (`chore`, so no release; the image takes it at the next
release), and the pin keeps moving even where Dependabot suppresses digest-only refreshes of an unchanged versioned tag.
A Node security release therefore reaches the image only after that PR merges and the next release runs. Dependabot
rewrites only literal `FROM` lines, so the image may not come from an `ARG`, and the `base.name` label names the Node
line (`node:22-alpine`), which those bumps leave unchanged. `tests/dockerfile-base-pin.test.js` fails on a tag-only or
short-tag pin, an `ARG` image, a `FROM` it cannot parse, stages on different bases, a label naming another major, or a
version below `engines.node`. It runs offline, so only the form is checked there: `docker-modern.yml`'s pull_request job
("Verify the Base Image Pin") resolves each pinned `FROM` against the registry and fails unless it is an image index
listing linux/amd64 and linux/arm64, which catches a per-platform or nonexistent digest before release.

**Claude workflows authenticate with the owner's subscription token**: `claude.yml` (`@claude` mentions) and
`claude-code-review.yml` (PR opens and pushes from a same-repo branch, unless the event's sender is a bot) pass
`claude_code_oauth_token: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}` to `anthropics/claude-code-action` (v1 line), so their
runs draw on the Claude subscription, not API billing. `claude setup-token` mints the token, valid for one year;
`gh api repos/docdyhr/mcp-wordpress/actions/secrets/CLAUDE_CODE_OAUTH_TOKEN --jq .updated_at` shows when the secret was
last set, not when the token was minted. Rotate it with `claude setup-token`, then
`gh secret set CLAUDE_CODE_OAUTH_TOKEN --repo docdyhr/mcp-wordpress` (paste at the prompt). The action hides Claude's
output by default, so a failed first request, such as a rejected or expired token, shows only as `is_error: true`,
`total_cost_usd: 0` and a `duration_ms` of about 200 in the result block; re-run the job with debug logging to see the
error. Never pass `anthropic_api_key`, or set an `ANTHROPIC_API_KEY` env, beside it: `ANTHROPIC_API_KEY` outranks the
OAuth token and would silently resume API billing. A PR cannot exercise its own edits to these workflows: on the PR the
action exits early ("Skipping action due to workflow validation") and the check shows green, and `@claude` issue
comments run the default branch's copy. So an auth change is verified only by the first run after merge.

**No workflow uses `pull_request_target`**: GitHub restricts it on public repositories by default, and a restricted run
ends in `startup_failure` with no job and no log (the reason is only in the run page's annotation). `labeler.yml` runs
on `pull_request`, which grants its `permissions` to same-repo and Dependabot PRs; a fork PR's token stays read-only, so
the job skips forks. `tests/workflow-triggers.test.js` (batch 4) fails on any `pull_request_target` trigger.

**`.github/dependabot.yml` fails as a whole**: one invalid value makes GitHub reject the entire file. Dependabot keeps
using the last valid version, if there is one, so edits silently stop taking effect. The only trace is a failing
`.github/dependabot.yml` check run on the commit that changed the file. That check is not required, so it was ignored
and blocked nothing. This file was never valid on main from 2025-07 to 2026-10 (a group
`update-types: ["security-update"]`), so no scheduled version update ever ran. Security updates kept running, which hid
it. `tests/dependabot-config.test.js` (batch 4) checks the file against the schema's allowed keys and value types.
Dependabot validates only default-branch commits, so after merging an edit, check that check run on the merge commit (a
PR head never gets one). Keep `target-branch` unset (once it is set, the entry's options stop applying to security
updates), give every ecosystem an `applies-to: "security-updates"` group, and put no `security` label at entry level
(entry labels go on version-update PRs too). Commit-message prefixes: npm production `fix`, so a bump cuts a patch
release and reaches the lockfile-built Docker image and DXT bundle (grouped security PRs take it even when every package
in them is dev-only, #335); npm development and docker `chore`; github-actions `ci`. Two majors are ignored and bumped
by hand: `typescript` (only once `@typescript-eslint` accepts the new major) and the Docker `node` image (moved to the
next even-numbered LTS line together with `engines` and the CI matrix). `@vitest/*` stays in the
`development-dependencies` group so it moves with `vitest`. The `vite` override is held below 8.4 for a timing test
(`tests/AGENTS.md` says why and when to lift it); a vite advisory fixed only on 8.4.x lifts it first.

**An `overrides` entry stays inside the major its requirers declare when that major has a patched release**: an override
replaces the requirer's range in both directions, and `npm ls` flags neither. `fast-uri` is held at `>=3.1.9 <4.0.0`
because `ajv` 8 (production, via `@modelcontextprotocol/sdk`) declares `^3.0.1` and every fast-uri advisory either lists
a 3.x fix or does not affect 3.x. Before adding or raising an override, read the advisory's fix for each major. Keep an
override while a requirer's range still admits an affected version and the override selects a patched one inside that
range, as the `fast-uri` floor does. Drop it once it selects no patched release: either no requirer's range admits an
affected version any more (`re2js`, once markdownlint pinned 2.9.1), or its target is itself vulnerable. A pin to a
vulnerable version lifts nobody: `readdir-glob` (`^10.2.2`, via archiver) stays on minimatch 10.x, inside
GHSA-g3hv-75wg-m249, which only 11.0.1 fixes.

**Production Docker image has no npm**: `Dockerfile`'s production stage removes the `node:22-alpine` base image's
bundled npm CLI (`node_modules`, `npm`, `npx` binaries) entirely — the container's entrypoint only ever runs
`node dist/index.js` (`CMD`/`HEALTHCHECK`), and `docs/DOCKER.md`'s documented `docker exec` usage only ever invokes
`node` directly, so npm is never needed at runtime. Do not add a runtime code path (health check, `docker exec`
instructions, `bin/*.js` scripts run inside the container) that shells out to `npm`/`npx` without restoring it first.
This also means npm's own vendored dependencies (`tar`, `brace-expansion`, `picomatch`, `sigstore` — CVEs in npm's
internals that `npm audit --omit=dev` never surfaces since they're not in this project's own dependency tree, but that
periodically tripped the post-push Trivy HIGH/CRITICAL image-scan gate) are gone from the shipped image; `corepack` is a
separate package and is unaffected.

**`release.config.js`'s `changelogTitle` must byte-match Prettier's output**: `@semantic-release/changelog` only skips
prepending a fresh `# Changelog` header when the live `CHANGELOG.md` already `startsWith()` the configured
`changelogTitle` — a byte-exact check (`node_modules/@semantic-release/changelog/lib/prepare.js`). Prettier's
`proseWrap: "always"` wraps the intro paragraph at a specific point; if `changelogTitle` wraps it differently, the check
silently fails on every release and prepends a duplicate header, compounding on each subsequent release (hit in the
3.3.29 release commit, fixed in #230). If `.prettierrc.json`'s `printWidth`/`proseWrap` or the intro text ever change,
run `npx prettier --write CHANGELOG.md` and copy the new byte-exact header into `changelogTitle`.

**`release.config.js` runs an inline `formatChangelog` prepare plugin** between `@semantic-release/changelog` and
`@semantic-release/git` that reformats `CHANGELOG.md` with Prettier's JS API before the release commit — otherwise
semantic-release writes raw conventional-changelog output (unwrapped lines, `*` bullets) straight to disk, which fails
`format:check` on the very next release. This happened after 3.3.30 (patched by hand in #232); this plugin exists so it
self-heals instead of needing another manual patch each time. If this plugin is ever removed, the failure mode returns.

**Claude Code Review posts one sticky comment per PR**: `claude-code-review.yml` sets `track_progress: true`, so
`claude-code-action` runs in tag mode and writes the review into a top-level tracking comment, and
`use_sticky_comment: true`, so each push rewrites that comment instead of adding one; a newer push cancels the running
review (job-level `concurrency`). Keep both: with a plain `prompt` alone the action runs in agent mode, which has no
comment tools, so the review runs and posts nothing. Tag mode also grants file edits, `git add`/`commit`/`rm` and a
`git-push.sh` wrapper, and it feeds the PR's comments into the prompt. So the job denies those tools in `claude_args`
and reads comments only from `docdyhr` (`include_comments_by_actor`): keep the automatic review unable to change
anything off the runner. The PR body is not filtered. The comment opens no review thread, so it never blocks the merge.
The sticky lookup reuses the first top-level comment by a Claude bot on the PR's first page of comments, so a top-level
`@claude` answer (`claude.yml`) that predates the PR's first review is overwritten; answers in review threads are not.

## Development Workflow

Branch naming: `feature/...`, `fix/...`, `chore/...`. Commits: Conventional Commits (`feat:`, `fix:`, `chore:`, etc.).
Quality gates before a PR: `npm test && npm run lint && npm run format:check && npm run security:scan && npm run build`.
`format:check` also runs in PR CI (`main-ci.yml` Quality Checks) and in `release.yml` before semantic-release. A
formatter bump that changes prettier's output needs a reformat commit in the same PR.

**`.husky/pre-push` tests the checked-out tree, so it refuses a push that does not include HEAD**: it reads git's
pushed-ref lines from stdin and fails, before building, when no branch being pushed is at HEAD (tags, notes and deletes
are skipped). One pushed branch at HEAD is enough, so other branches pushed in the same command go untested. Push a
branch from the checkout or worktree that has it checked out (`git worktree list` names it), not with
`git -C <other checkout> push origin <branch>`. Run by hand at a terminal or with stdin closed, the hook gets no ref
list and checks the working tree; an open stdin that never closes leaves it waiting, so `npm run test:pre-push` passes
`</dev/null`. `tests/husky-pre-push.test.js` (batch 4) runs the real hook with `npm` and `node` stubbed. It also runs
inside the hook (`test:safe`), where git sets `GIT_DIR` for a push from a linked worktree, so a test that spawns git
strips every `GIT_*` variable from the child's environment.

## Security Notes

- Never commit credentials or config files (`mcp-wordpress.config.json` and `.env` are gitignored)
- Branch protection enforced on main; PRs required for all changes
- CodeQL + Trivy scanning enabled in CI
- `scheduled-security.yml` (weekly, Monday 04:00 UTC) runs the production audit gate (`npm run security:scan`) and a
  Trivy filesystem scan of the whole checkout, `node_modules` included, with no `skip-dirs`. Trivy covers what the audit
  cannot see: non-npm artifacts vendored inside packages, such as a bundled `Gemfile.lock`. Trivy skips npm dev
  dependencies by default, so dev-only npm CVEs are left to Dependabot alerts. A failure in either step opens, or
  comments on, an issue labelled `scheduled-security-scan`
- Run `npm run security:scan` before commits
- Vendored agent skills (`.claude/skills/`) are advisory: where one conflicts with an AGENTS.md rule, the AGENTS.md rule
  wins. In particular:
  - Dependabot edits keep the invariants under CI/CD Pipeline and never set `open-pull-requests-limit: 0`
  - Never start the server or send tool calls against a site from `.env` or `mcp-wordpress.config.json`; use a
    disposable test site or mocks
  - Install smoke tests use `npm pack` then `npm install --prefix <tmp-dir> <tarball>`, never `npm install -g` or
    `npx -y mcp-wordpress` (both run the published package, not the candidate)
    - Never print secret values; report `.env` and config files only as present or ignored
- `package.json` sets `scarfSettings.enabled: false`: `@scarf/scarf` (a dependency of `@pact-foundation/pact`) otherwise
  sends install analytics from its postinstall on every `npm ci`, in CI and in the Docker builder

---

## DOX Framework

- DOX is a highly performant AGENTS.md hierarchy installed here
- Agent must follow DOX instructions across any edits

### Core Contract

- AGENTS.md files are binding work contracts for their subtrees
- Work products, source materials, instructions, records, assets, and durable docs must stay understandable from the
  nearest applicable AGENTS.md plus every parent AGENTS.md above it

### Read Before Editing

1. Read the root AGENTS.md
2. Identify every file or folder you expect to touch
3. Walk from the repository root to each target path
4. Read every AGENTS.md found along each route
5. If a parent AGENTS.md lists a child AGENTS.md whose scope contains the path, read that child and continue from there
6. Use the nearest AGENTS.md as the local contract and parent docs for repo-wide rules
7. If docs conflict, the closer doc controls local work details, but no child doc may weaken DOX

Do not rely on memory. Re-read the applicable DOX chain in the current session before editing.

### Update After Editing

Every meaningful change requires a DOX pass before the task is done.

Update the closest owning AGENTS.md when a change affects:

- purpose, scope, ownership, or responsibilities
- durable structure, contracts, workflows, or operating rules
- required inputs, outputs, permissions, constraints, side effects, or artifacts
- user preferences about behavior, communication, process, organization, or quality
- AGENTS.md creation, deletion, move, rename, or index contents

Update parent docs when parent-level structure, ownership, workflow, or child index changes. Update child docs when
parent changes alter local rules. Remove stale or contradictory text immediately. Small edits that do not change
behavior or contracts may leave docs unchanged, but the DOX pass still must happen.

### Hierarchy

- Root AGENTS.md is the DOX rail: project-wide instructions, global preferences, durable workflow rules, and the
  top-level Child DOX Index
- Child AGENTS.md files own domain-specific instructions and their own Child DOX Index
- Each parent explains what its direct children cover and what stays owned by the parent
- The closer a doc is to the work, the more specific and practical it must be

### Child Doc Shape

- Create a child AGENTS.md when a folder becomes a durable boundary with its own purpose, rules, responsibilities,
  workflow, materials, or quality standards
- Work Guidance must reflect the current standards of the project or user instructions; if there are no specific
  standards or instructions yet, leave it empty
- Verification must reflect an existing check; if no verification framework exists yet, leave it empty and update it
  when one exists

Default section order:

- Purpose
- Ownership
- Local Contracts
- Work Guidance
- Verification
- Child DOX Index

### Style

- Keep docs concise, current, and operational
- Document stable contracts, not diary entries
- Put broad rules in parent docs and concrete details in child docs
- Prefer direct bullets with explicit names
- Do not duplicate rules across many files unless each scope needs a local version
- Delete stale notes instead of explaining history
- Trim obvious statements, repeated rules, misplaced detail, and warnings for risks that no longer exist

### Closeout

1. Re-check changed paths against the DOX chain
2. Update nearest owning docs and any affected parents or children
3. Refresh every affected Child DOX Index
4. Remove stale or contradictory text
5. Run existing verification when relevant
6. Report any docs intentionally left unchanged and why

### User Preferences

When the user requests a durable behavior change, record it here or in the relevant child AGENTS.md.

- Documentation updates (CHANGELOG, README) should accompany code changes in the same PR, not be deferred.

### Child DOX Index

- `.claude/skills/AGENTS.md` — vendored agent skills (Claude Code + Copilot); edit via upstream, not in place (one
  documented correction in `dependabot`)
- `.zed/AGENTS.md` — project-scoped Zed language associations for configuration templates and generated output
- `src/AGENTS.md` — source-wide TypeScript/ESLint conventions, composition-pattern DI, logger usage; indexes its own
  children
- `tests/AGENTS.md` — Vitest configs, coverage thresholds, test-against-dist convention
- `scripts/AGENTS.md` — 73 operational scripts (release, auth-fix, health, docker, CI helpers); flags destructive ones
