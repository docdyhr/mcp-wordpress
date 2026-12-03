/**
 * Guards the triggers of .github/workflows/*.yml.
 *
 * GitHub restricts `pull_request_target` on public repositories by default unless an Actions policy allows it.
 * From 2026-12-02 every PR Labeler run (the only workflow using it) ended in `startup_failure` with no job and no log.
 * `pull_request` gives same-repo and Dependabot PRs the workflow's declared `permissions`; a fork PR's token stays
 * read-only, so a job that writes to the PR has to skip forks instead of failing on them.
 */

import { readFileSync, readdirSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { parse } from "yaml";

const __dirname = dirname(fileURLToPath(import.meta.url));
const WORKFLOWS_DIR = join(__dirname, "../.github/workflows");

const workflowFiles = readdirSync(WORKFLOWS_DIR).filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"));

function triggersOf(doc) {
  const on = doc.on ?? doc[true];
  if (typeof on === "string") return [on];
  if (Array.isArray(on)) return on;
  return Object.keys(on ?? {});
}

describe("workflow triggers", () => {
  it("reads every workflow file", () => {
    expect(workflowFiles.length).toBeGreaterThan(5);
  });

  it.each(workflowFiles)("%s does not use pull_request_target", (file) => {
    const doc = parse(readFileSync(join(WORKFLOWS_DIR, file), "utf8"));
    const triggers = triggersOf(doc);
    expect(triggers.length).toBeGreaterThan(0);
    expect(triggers).not.toContain("pull_request_target");
  });

  it("PR Labeler runs on pull_request and skips fork PRs", () => {
    const doc = parse(readFileSync(join(WORKFLOWS_DIR, "labeler.yml"), "utf8"));
    expect(triggersOf(doc)).toContain("pull_request");
    expect(doc.permissions?.["pull-requests"]).toBe("write");
    expect(doc.jobs.label.if).toBe("github.event.pull_request.head.repo.full_name == github.repository");
    // a newer push cancels a run still labelling the previous diff
    expect(doc.concurrency).toEqual({
      group: "labeler-${{ github.event.pull_request.number }}",
      "cancel-in-progress": true,
    });
  });
});
