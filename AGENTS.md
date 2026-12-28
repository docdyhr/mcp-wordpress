# mcp-wordpress

MCP server for WordPress (TypeScript ESM, MCP SDK). User docs: `README.md` and `docs/`. Per-directory contracts: the
Child DOX Index at the end of this file. Read the applicable child doc before editing.

## Commands

```bash
npm run build          # clean + tsc && tsc-alias; tests run against dist/, so build first
npm test               # npm run test:batch (batches 1-4)
npm run lint           # eslint src/ tests/
npm run typecheck      # tsc --noEmit
npm run format:check   # prettier; also runs in PR CI and in release.yml before semantic-release
npm run security:scan  # blocking production npm-audit gate against security-exceptions.json
npm run dev            # build + run with DEBUG=true
npm run health         # system check
```

Before a PR: `npm test && npm run lint && npm run format:check && npm run security:scan && npm run build`. A formatter
bump that changes Prettier's output needs its reformat commit in the same PR. Branches `feature/`, `fix/`, `chore/`;
Conventional Commits. `docs`, `style`, `test`, `build`, `ci` and `chore` cut no release (`release.config.js`).

## Security Notes

- Never commit credentials (`.env` and `mcp-wordpress.config.json` are gitignored). Never print secret values; report
  those files only as present or ignored.
- Never start the server or send tool calls against a site from `.env` or `mcp-wordpress.config.json`; use a disposable
  test site or mocks.
- Install smoke tests use `npm pack` then `npm install --prefix <tmp-dir> <tarball>`, never `npm install -g` or
  `npx -y mcp-wordpress` (both run the published package, not the candidate).
- Vendored agent skills (`.claude/skills/`) are advisory: AGENTS.md rules win where they conflict. Dependabot edits keep
  the `.github/AGENTS.md` invariants and never set `open-pull-requests-limit: 0`.
- Keep `scarfSettings.enabled: false` in `package.json`: otherwise `@scarf/scarf` sends install analytics from its
  postinstall on every `npm ci`, in CI and in the Docker builder.

## Root Files

- **`engines.node` (`>=22.22.2`) follows the dev tooling, not the server** (lint-staged, nock, the semantic-release
  plugins, markdownlint-cli through `ini`). `@semantic-release/changelog`, `@semantic-release/git` and `ini` also reject
  Node 23 and 24.0–24.14, which the range admits; CI runs current 22 and 24. Compare a dev-tool major's `engines` with
  it first. Raising it changes `package.json`, `PRODUCTION.md`, both CONTRIBUTING files and the Node mentions under
  `docs/` together.
- **The lockfile's `semantic-release` 26 and the plugins it depends on declare Node `>=26.13`**, above `engines`. The
  release job does not use them (its action runs its own copy); `npm run release` and `release:dry` do. On Node 22 and
  24, which CI runs, `npm ci` accepted a lockfile missing one of its dependencies that Node 26 rejects, so
  `tests/package-lock-complete.test.js` checks the lockfile itself.
- **An `overrides` entry stays inside the major its requirers declare when that major has a patched release**
  (`fast-uri` `>=3.1.9 <4.0.0`, because `ajv` 8 declares `^3.0.1`); `npm ls` flags neither direction. Read the
  advisory's fix for each major first. Drop an override once it selects no patched release: no requirer admits an
  affected version, or its target is itself vulnerable. The `vite` hold (`tests/AGENTS.md`) yields to a vite advisory
  fixed only on 8.4.x.
- **`Dockerfile` base image**: both `FROM` lines pin a full Node tag plus the multi-platform image-index digest, taken
  from the top-level `Digest` of `docker buildx imagetools inspect node:<tag>`, never one platform's manifest. No `ARG`
  image: Dependabot rewrites only literal `FROM` lines. `tests/dockerfile-base-pin.test.js` checks the form.
- **The production Docker image has no npm**: its stage deletes npm and npx, and the container only runs `node`. Don't
  add a runtime path (health check, `docker exec` docs, `bin/*.js`) that calls `npm`/`npx` without restoring it.
- **`release.config.js`'s `changelogTitle` must byte-match Prettier's output** of the `CHANGELOG.md` header, or every
  release prepends a duplicate header. If `.prettierrc.json` wrapping or the intro text changes, run
  `npx prettier --write CHANGELOG.md` and copy the new header into `changelogTitle`. Keep its inline `formatChangelog`
  plugin: without it the release commit's CHANGELOG fails `format:check` on the next release.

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
- `.github/AGENTS.md` — workflows (release, Docker, Claude, action pins) and `dependabot.yml` invariants
- `.zed/AGENTS.md` — project-scoped Zed language associations for configuration templates and generated output
- `src/AGENTS.md` — source-wide TypeScript/ESLint conventions, composition-pattern DI, logger usage; indexes its own
  children
- `tests/AGENTS.md` — Vitest configs, coverage thresholds, test-against-dist convention
- `scripts/AGENTS.md` — 70 operational scripts (release, auth-fix, health, docker, CI helpers); flags destructive ones
