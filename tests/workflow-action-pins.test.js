/**
 * Guards that every action a workflow runs is pinned to a full commit SHA.
 *
 * A tag (`@v4`) or branch (`@main`) is mutable: whoever controls the action's repository can point it at new code,
 * which then runs with this repository's token and secrets (Docker Hub, npm OIDC, the Claude OAuth token). A 40-hex
 * commit SHA is not. Each pin carries its version as a trailing comment (`@<sha> # v4.4.1`), which Dependabot's
 * github-actions updates read and rewrite together with the SHA.
 */

import { readFileSync, readdirSync, existsSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join, relative } from "path";
import { parse } from "yaml";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SHA_REF = /^[^@\s]+@[0-9a-f]{40}$/;
const DOCKER_DIGEST = /^docker:\/\/[^@\s]+@sha256:[0-9a-f]{64}$/;

function yamlFilesUnder(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return yamlFilesUnder(path);
    return /\.ya?ml$/.test(entry.name) ? [path] : [];
  });
}

const workflowFiles = yamlFilesUnder(join(root, ".github/workflows"));
const actionFiles = yamlFilesUnder(join(root, ".github")).filter((path) => /(^|\/)action\.ya?ml$/.test(path));
const files = [...workflowFiles, ...actionFiles];

/** `uses:` values as GitHub reads them: job-level reusable workflows, job steps and composite-action steps. */
function parsedUses(doc) {
  const jobs = Object.values(doc?.jobs ?? {});
  return [
    ...jobs.map((job) => job?.uses),
    ...jobs.flatMap((job) => job?.steps ?? []).map((step) => step?.uses),
    ...(doc?.runs?.steps ?? []).map((step) => step?.uses),
  ].filter((uses) => uses !== undefined);
}

/** `uses:` lines as written, with their trailing comment. */
function rawUsesLines(text) {
  return text
    .split("\n")
    .map((line, index) => ({ line: line.trim(), number: index + 1 }))
    .filter(({ line }) => /^(-\s+)?uses:/.test(line));
}

const isLocal = (uses) => uses.startsWith("./");

const refs = files.flatMap((path) => {
  const text = readFileSync(path, "utf8");
  return parsedUses(parse(text)).map((uses) => ({ file: relative(root, path), uses: String(uses) }));
});

const lines = files.flatMap((path) =>
  rawUsesLines(readFileSync(path, "utf8")).map((entry) => ({ file: relative(root, path), ...entry })),
);

describe("GitHub Actions references", () => {
  it("finds the workflows and their uses: references", () => {
    // An empty scan would pass every check below vacuously
    expect(workflowFiles.length).toBeGreaterThan(0);
    expect(refs.length).toBeGreaterThan(0);
  });

  it("reads every uses: line the parser sees, and no more", () => {
    // A flow-style or oddly indented `uses:` would escape the line check while GitHub still runs it
    expect(lines.length).toBe(refs.length);
  });

  it.each(refs.map((ref) => [`${ref.file}: ${ref.uses}`, ref]))("pins %s to a commit SHA", (_label, { uses }) => {
    if (isLocal(uses)) return;
    if (uses.startsWith("docker://")) {
      expect(uses).toMatch(DOCKER_DIGEST);
      return;
    }
    expect(uses).toMatch(SHA_REF);
  });

  it.each(lines.map((entry) => [`${entry.file}:${entry.number}`, entry]))(
    "%s names the pinned version in a trailing comment",
    (_label, { line }) => {
      const value = line.replace(/^(-\s+)?uses:\s*/, "");
      if (isLocal(value) || value.startsWith("docker://")) return;
      // Dependabot copies the upstream tag into the comment, with or without a leading `v`
      expect(value).toMatch(/^\S+@[0-9a-f]{40} # v?\d+(\.\d+){0,2}\S*$/);
    },
  );
});
