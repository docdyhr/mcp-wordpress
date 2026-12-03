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
import { basename, dirname, join, relative } from "path";
import { parseDocument } from "yaml";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SHA_REF = /^[^@\s]+@[0-9a-f]{40}$/;
const DOCKER_DIGEST = /^docker:\/\/[^@\s]+@sha256:[0-9a-f]{64}$/;
// What follows the value on its own line: one comment naming a version tag, `v1`, `v1.2`, `1.2.3` or `v1.2.3-rc.1`.
// Dependabot copies the upstream tag into the comment, with or without a leading `v`.
const VERSION_COMMENT = /^\s+# v?\d+(\.\d+){0,2}(-[0-9A-Za-z]+(\.[0-9A-Za-z]+)*)?$/;
// A `uses:` line written out as text, e.g. in a script's heredoc that generates a workflow.
const PINNED_LINE = /^\S+@[0-9a-f]{40}\s+# v?\d+(\.\d+){0,2}(-[0-9A-Za-z]+(\.[0-9A-Za-z]+)*)?$/;

function filesUnder(dir, keep) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return filesUnder(path, keep);
    return keep(entry.name) ? [path] : [];
  });
}

const isYaml = (name) => /\.ya?ml$/.test(name);
const workflowFiles = filesUnder(join(root, ".github/workflows"), isYaml);
// basename, not a `/` regex over the path: on Windows join() separates with `\`
const actionFiles = filesUnder(join(root, ".github"), isYaml).filter((path) => /^action\.ya?ml$/.test(basename(path)));
const files = [...workflowFiles, ...actionFiles];

/** The `uses:` value nodes GitHub reads: job-level reusable workflows, job steps and composite-action steps. */
function usesNodes(doc) {
  const items = (collection) => collection?.items ?? [];
  const jobs = items(doc.get("jobs")).map((pair) => pair.value);
  return [
    ...jobs.map((job) => job?.get?.("uses", true)),
    ...jobs.flatMap((job) => items(job?.get?.("steps"))).map((step) => step?.get?.("uses", true)),
    ...items(doc.getIn(["runs", "steps"])).map((step) => step?.get?.("uses", true)),
  ].filter((node) => node !== undefined);
}

/**
 * Each reference with the text after its value on the same source line. Reading the comment from the node's own
 * line, not from lines that merely look like `uses:`, means a flow-style step or a `uses:`-shaped line inside a
 * `run: |` script cannot stand in for another reference's comment.
 */
const refs = files.flatMap((path) => {
  const text = readFileSync(path, "utf8");
  const doc = parseDocument(text);
  return usesNodes(doc).map((node) => {
    const [start, valueEnd] = node.range ?? [0, 0];
    const lineEnd = text.indexOf("\n", valueEnd);
    return {
      file: relative(root, path),
      line: text.slice(0, start).split("\n").length,
      uses: String(node.value ?? node),
      scalar: node.type === "PLAIN" || node.type?.startsWith?.("QUOTE"),
      // a CRLF checkout (core.autocrlf on Windows) leaves `\r` before the `\n`
      after: text.slice(valueEnd, lineEnd === -1 ? text.length : lineEnd).replace(/\r$/, ""),
    };
  });
});

/** `uses: owner/repo@ref` lines as written, for files that are not YAML themselves. */
function usesLines(text) {
  return text
    .split("\n")
    .map((line, index) => ({
      value: line.trim().replace(/^(-\s+)?uses:\s*/, ""),
      line: line.trim(),
      number: index + 1,
    }))
    .filter(({ line }) => /^(-\s+)?uses:\s*[^\s@]+@/.test(line))
    .filter(({ value }) => !value.startsWith("./") && !value.startsWith("docker://"));
}

// Scripts that write workflows (scripts/adjust-branch-protection.sh) must generate pinned ones too
const generatorLines = filesUnder(join(root, "scripts"), () => true).flatMap((path) =>
  usesLines(readFileSync(path, "utf8")).map((entry) => ({ file: relative(root, path), ...entry })),
);

const isLocal = (uses) => uses.startsWith("./");
const isRemote = (uses) => !isLocal(uses) && !uses.startsWith("docker://");

describe("GitHub Actions references", () => {
  it("finds the workflows and their uses: references", () => {
    // An empty scan would pass every check below vacuously
    expect(workflowFiles.length).toBeGreaterThan(0);
    expect(refs.length).toBeGreaterThan(0);
  });

  it("reads uses: lines from text, so an empty generator scan means there are none", () => {
    // Same count as the parser on a real workflow, so the line pattern is known to match pinned lines
    const sample = workflowFiles[0];
    const parsed = refs.filter((ref) => ref.file === relative(root, sample) && isRemote(ref.uses));
    expect(parsed.length).toBeGreaterThan(0);
    expect(usesLines(readFileSync(sample, "utf8")).length).toBe(parsed.length);
  });

  it.each(refs.map((ref) => [`${ref.file}:${ref.line}: ${ref.uses}`, ref]))(
    "%s is pinned to a commit SHA",
    (_label, { uses, scalar }) => {
      expect(scalar).toBe(true);
      if (isLocal(uses)) return;
      if (uses.startsWith("docker://")) {
        expect(uses).toMatch(DOCKER_DIGEST);
        return;
      }
      expect(uses).toMatch(SHA_REF);
    },
  );

  it.each(refs.filter((ref) => isRemote(ref.uses)).map((ref) => [`${ref.file}:${ref.line}`, ref]))(
    "%s names the pinned version in a trailing comment on its own line",
    (_label, { after }) => {
      // A flow-style step (`- { uses: x@sha }`) leaves ` }` here and fails: write `uses:` in block style
      expect(after).toMatch(VERSION_COMMENT);
    },
  );

  it.each(generatorLines.map((entry) => [`${entry.file}:${entry.number}`, entry]))(
    "%s generates a pinned, commented uses: line",
    (_label, { value }) => {
      expect(value).toMatch(PINNED_LINE);
    },
  );
});
