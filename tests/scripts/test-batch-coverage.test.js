/**
 * Batch-coverage meta-test.
 *
 * The suite runs in four batches whose directories are named explicitly in three places that gate merges or pushes:
 * `package.json` `test:batch:*` (`npm test`), the `main-ci.yml` test matrix `path` (CI), and `TEST_BATCHES` in
 * `scripts/run-tests-safe.cjs` (the pre-push hook). A test directory none of them names never runs anywhere:
 * `tests/scripts/` ran in none of them until 2026-10, although `vitest run tests/scripts/` was green.
 *
 * Every test file vitest would collect under `tests/` must be matched by a batch in each runner.
 */

import { spawnSync } from "child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { createRequire } from "module";
import { tmpdir } from "os";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { parse } from "yaml";

const require = createRequire(import.meta.url);
const {
  RUNNERS,
  listTestFiles,
  pathMatches,
  checkCoverage,
  packageJsonBatches,
  runnerBatches,
} = require("../../scripts/test-batch-coverage.cjs");

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "../..");
const SCRIPT = join(REPO_ROOT, "scripts/test-batch-coverage.cjs");
const SAFE_RUNNER = join(REPO_ROOT, "scripts/run-tests-safe.cjs");
const VITEST_INCLUDE = ["tests/**/*.test.js", "tests/**/*.spec.js"];

/** A throwaway repo root holding the real runner definitions plus the given test files. */
function fixtureRoot(testFiles) {
  const root = mkdtempSync(join(tmpdir(), "batch-coverage-"));
  writeFileSync(join(root, "package.json"), readFileSync(join(REPO_ROOT, "package.json")));
  mkdirSync(join(root, ".github/workflows"), { recursive: true });
  writeFileSync(
    join(root, ".github/workflows/main-ci.yml"),
    readFileSync(join(REPO_ROOT, ".github/workflows/main-ci.yml")),
  );
  mkdirSync(join(root, "scripts"), { recursive: true });
  for (const script of ["scripts/run-tests-safe.cjs", "scripts/test-batch-coverage.cjs"]) {
    writeFileSync(join(root, script), readFileSync(join(REPO_ROOT, script)));
  }
  for (const file of testFiles) {
    mkdirSync(join(root, dirname(file)), { recursive: true });
    writeFileSync(join(root, file), "");
  }
  return root;
}

describe("test batch coverage", () => {
  const files = listTestFiles(REPO_ROOT);
  const runners = runnerBatches(REPO_ROOT);

  it("inventories the test files under tests/", () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files).toContain("tests/scripts/security-audit-gate.test.js");
    expect(files).toContain("tests/scripts/test-batch-coverage.test.js");
    expect(files).toContain("tests/workflow-triggers.test.js");
    expect(files.every((f) => f.startsWith("tests/"))).toBe(true);
  });

  it.each(["vitest.config.ts", "vitest.memory-safe.config.ts"])(
    "%s collects exactly the patterns the inventory uses",
    (config) => {
      const text = readFileSync(join(REPO_ROOT, config), "utf8");
      const include = text.match(/^\s*include:\s*(\[[^\]]*\])/m);
      expect(include).not.toBeNull();
      expect(JSON.parse(include[1])).toEqual(VITEST_INCLUDE);
    },
  );

  it("reads the batches of all three gating runners", () => {
    expect(Object.keys(runners).sort()).toEqual([...RUNNERS].sort());
    for (const runner of RUNNERS) {
      expect(runners[runner].length).toBeGreaterThanOrEqual(4);
      for (const batch of runners[runner]) expect(batch.paths.length).toBeGreaterThan(0);
    }
  });

  it.each(RUNNERS)("every test file under tests/ is covered by a batch of %s", (runner) => {
    const report = checkCoverage(runners[runner], files);
    expect(report.uncovered).toEqual([]);
    expect(report.covered).toBe(files.length);
  });

  it.each(RUNNERS)("every batch entry of %s matches at least one test file", (runner) => {
    expect(checkCoverage(runners[runner], files).unusedEntries).toEqual([]);
  });

  it("the three runners name the same batches in the same order", () => {
    const pathsOf = (runner) => runners[runner].map((batch) => batch.paths);
    const [reference, ...others] = RUNNERS;
    for (const runner of others) expect(pathsOf(runner)).toEqual(pathsOf(reference));
  });

  it("npm test chains every test:batch:N script", () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8"));
    expect(pkg.scripts.test).toBe("npm run test:batch");
    const defined = Object.keys(pkg.scripts).filter((name) => /^test:batch:\d+$/.test(name));
    expect(packageJsonBatches(pkg).map((batch) => batch.name)).toEqual(defined);
  });

  it("the CI test job passes each matrix path to vitest", () => {
    const doc = parse(readFileSync(join(REPO_ROOT, ".github/workflows/main-ci.yml"), "utf8"));
    const runs = doc.jobs.test.steps.map((step) => step.run ?? "").join("\n");
    expect(runs).toMatch(/vitest run \$\{\{ matrix\.suite\.path \}\}/);
  });

  describe("pathMatches", () => {
    it("matches a directory entry by path prefix, nested files included", () => {
      expect(pathMatches("tests/tools/", "tests/tools/posts/a.test.js")).toBe(true);
      expect(pathMatches("tests/tools", "tests/tools/a.test.js")).toBe(true);
      expect(pathMatches("tests/tool/", "tests/tools/a.test.js")).toBe(false);
      expect(pathMatches("tests/tool", "tests/tools/a.test.js")).toBe(false);
    });

    it("expands a root glob one level only, as the shell does", () => {
      expect(pathMatches("tests/*.test.js", "tests/a.test.js")).toBe(true);
      expect(pathMatches("tests/*.test.js", "tests/bin/a.test.js")).toBe(false);
      expect(pathMatches("tests/*.test.js", "tests/a.spec.js")).toBe(false);
    });

    it("regression: a glob does not match a dotfile, as sh and bash do not expand * to one", () => {
      expect(pathMatches("tests/*.test.js", "tests/.wip.test.js")).toBe(false);
      expect(pathMatches("tests/a*.test.js", "tests/a.test.js")).toBe(true);
      expect(checkCoverage([{ name: "root", paths: ["tests/*.test.js"] }], ["tests/.wip.test.js"]).uncovered).toEqual([
        "tests/.wip.test.js",
      ]);
    });

    it("matches a file entry exactly", () => {
      expect(pathMatches("tests/a.test.js", "tests/a.test.js")).toBe(true);
      expect(pathMatches("tests/a.test.js", "tests/a.test.jsx")).toBe(false);
    });
  });

  describe("checkCoverage", () => {
    it("regression: reports a test file whose directory no batch names", () => {
      // The 2026-10 gap: tests/scripts/ existed, every batch skipped it, and nothing failed.
      const batches = [{ name: "root-docs", paths: ["tests/*.test.js", "tests/bin/"] }];
      const report = checkCoverage(batches, ["tests/a.test.js", "tests/bin/b.test.js", "tests/scripts/c.test.js"]);
      expect(report).toMatchObject({ total: 3, covered: 2, uncovered: ["tests/scripts/c.test.js"] });
    });

    it("counts a file covered by two batches once and names entries that match nothing", () => {
      const batches = [
        { name: "one", paths: ["tests/a/"] },
        { name: "two", paths: ["tests/a/", "tests/gone/"] },
      ];
      const report = checkCoverage(batches, ["tests/a/x.test.js"]);
      expect(report).toMatchObject({ total: 1, covered: 1, uncovered: [] });
      expect(report.unusedEntries).toEqual([{ batch: "two", entry: "tests/gone/" }]);
      expect(report.perBatch).toEqual([
        { name: "one", files: 1 },
        { name: "two", files: 1 },
      ]);
    });
  });

  describe("barrier CLI", () => {
    it("reports N of N for every runner on this tree and exits 0", () => {
      const result = spawnSync(process.execPath, [SCRIPT], { cwd: REPO_ROOT, encoding: "utf8", timeout: 30_000 });
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      const counts = [...result.stdout.matchAll(/cover (\d+) of (\d+) test files/g)];
      expect(counts).toHaveLength(RUNNERS.length);
      for (const [, covered, total] of counts) {
        expect(Number(total)).toBe(files.length);
        expect(Number(covered)).toBe(files.length);
      }
    });

    it("regression: fails and names a test file that no batch covers", () => {
      const root = fixtureRoot(["tests/security/a.test.js", "tests/newdir/b.test.js"]);
      try {
        const result = spawnSync(process.execPath, [SCRIPT, "--root", root], { encoding: "utf8", timeout: 30_000 });
        expect(result.status).toBe(1);
        expect(result.stdout).toMatch(/cover 1 of 2 test files/);
        expect(result.stderr).toMatch(/tests\/newdir\/b\.test\.js/);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });

    it("regression: --root reads TEST_BATCHES from that checkout's run-tests-safe.cjs, not the checker's", () => {
      const root = fixtureRoot(["tests/security/a.test.js"]);
      try {
        const runner = join(root, "scripts/run-tests-safe.cjs");
        writeFileSync(runner, readFileSync(runner, "utf8").replace("'tests/security/'", "'tests/elsewhere/'"));
        const result = spawnSync(process.execPath, [SCRIPT, "--root", root], { encoding: "utf8", timeout: 30_000 });
        expect(result.status).toBe(1);
        expect(result.stdout).toMatch(/scripts\/run-tests-safe\.cjs: batches cover 0 of 1 test files/);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });

    it("regression: the pre-push runner refuses to start when a test file is covered by no batch", () => {
      // Fails before its first `npm run build`, so the fixture needs no project to build.
      const root = fixtureRoot(["tests/security/a.test.js", "tests/newdir/b.test.js"]);
      try {
        const result = spawnSync(process.execPath, [SAFE_RUNNER], { cwd: root, encoding: "utf8", timeout: 30_000 });
        expect(result.status).toBe(1);
        expect(result.stdout).toMatch(/cover 1 of 2 test files/);
        expect(result.stdout + result.stderr).toMatch(/tests\/newdir\/b\.test\.js/);
        expect(result.stdout).not.toMatch(/Building/);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  });
});
