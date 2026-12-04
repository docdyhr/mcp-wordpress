/**
 * Guards the pushed-ref check in .husky/pre-push.
 *
 * The hook builds and tests the checked-out tree, so it vouches for a push only when HEAD is what is being pushed.
 * `git -C <clone> push origin <branch>` from a checkout on another branch used to pass it against the wrong commit.
 * The hook now reads git's "<local ref> <local sha> <remote ref> <remote sha>" lines from stdin and refuses a push
 * in which no branch being pushed is at HEAD; deletes and tags are skipped. These tests run the real hook under
 * `sh -e` (as husky's dispatcher does) in a throwaway repository, with `npm` and `node` replaced by recorders, so
 * no build or test suite runs.
 */

import { execFileSync, spawnSync } from "child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const HOOK = join(root, ".husky/pre-push");
const ZERO = "0".repeat(40);

const RECORDER = `#!/bin/sh
echo "$(basename "$0") $*" >> "$FAKE_BIN_DIR/calls"
exit 0
`;

let repo;
let bin;
let headSha;
let otherSha;

const git = (...args) =>
  execFileSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args],
    {
      cwd: repo,
      encoding: "utf8",
    },
  ).trim();

function runHook(stdin) {
  const result = spawnSync("sh", ["-e", HOOK], {
    cwd: repo,
    input: stdin,
    encoding: "utf8",
    timeout: 30_000,
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FAKE_BIN_DIR: bin },
  });
  let calls = [];
  try {
    calls = readFileSync(join(bin, "calls"), "utf8").split("\n").filter(Boolean);
  } catch {
    // no recorder ran
  }
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, calls };
}

const line = (localRef, localSha, remoteRef = localRef, remoteSha = ZERO) =>
  `${localRef} ${localSha} ${remoteRef} ${remoteSha}\n`;

const CHECKS = ["npm run build", "npm run test:safe", "npm run test:security", "node scripts/security-audit-gate.js"];

describe(".husky/pre-push pushed-ref check", () => {
  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "pre-push-repo-"));
    bin = mkdtempSync(join(tmpdir(), "pre-push-bin-"));
    for (const name of ["npm", "node"]) {
      writeFileSync(join(bin, name), RECORDER);
      chmodSync(join(bin, name), 0o755);
    }
    git("init", "-q", "-b", "work");
    git("commit", "-q", "--allow-empty", "-m", "first");
    git("branch", "other");
    git("commit", "-q", "--allow-empty", "-m", "second");
    headSha = git("rev-parse", "HEAD");
    otherSha = git("rev-parse", "other");
  });

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true });
    rmSync(bin, { recursive: true, force: true });
  });

  it("runs the checks when the pushed branch is HEAD", () => {
    const r = runHook(line("refs/heads/work", headSha));
    expect(r.status).toBe(0);
    expect(r.calls).toEqual(CHECKS);
  });

  it("runs the checks for `git push origin HEAD:<branch>`", () => {
    const r = runHook(line("HEAD", headSha, "refs/heads/elsewhere"));
    expect(r.status).toBe(0);
    expect(r.calls).toEqual(CHECKS);
  });

  it("refuses a branch that is not HEAD, before building anything", () => {
    const r = runHook(line("refs/heads/other", otherSha));
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("Pushing refs/heads/other, but HEAD here is work");
    expect(r.stdout).toContain(headSha);
    expect(r.calls).toEqual([]);
  });

  it("skips tags: a tag push alone runs the checks on HEAD", () => {
    const r = runHook(line("refs/tags/v1", otherSha));
    expect(r.status).toBe(0);
    expect(r.calls).toEqual(CHECKS);
  });

  it("skips deletes (all-zero local sha)", () => {
    const r = runHook(line("(delete)", ZERO, "refs/heads/gone", otherSha));
    expect(r.status).toBe(0);
    expect(r.calls).toEqual(CHECKS);
  });

  it("still refuses a non-HEAD branch pushed together with a tag", () => {
    const r = runHook(line("refs/tags/v1", headSha) + line("refs/heads/other", otherSha));
    expect(r.status).toBe(1);
    expect(r.calls).toEqual([]);
  });

  it("runs the checks with an empty ref list (`npm run test:pre-push`)", () => {
    const r = runHook("");
    expect(r.status).toBe(0);
    expect(r.calls).toEqual(CHECKS);
  });

  it("is run by scripts/test-pre-push.sh with stdin closed, so it cannot wait on a terminal", () => {
    const script = readFileSync(join(root, "scripts/test-pre-push.sh"), "utf8");
    expect(script).toMatch(/bash "\$HOOK_FILE" <\/dev\/null/);
  });
});
