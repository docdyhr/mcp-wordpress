/**
 * Guards the Docker retry in release.yml, which no CI run exercises: it only runs after a release's
 * primary multi-platform build fails or times out.
 *
 * On the primary's builder the retry never built anything. The timed-out BuildKit solve was still running
 * there, so the identical retry solve attached to it and replayed its log (release 4.2.14). The retry
 * therefore removes that builder, creates a fresh one and names it explicitly. These tests fail if a later
 * edit drops the explicit builder, moves the new steps after the retry, gives them a different condition,
 * or lets the fresh builder or the retry build drift from the primary's options.
 */

import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { parse } from "yaml";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const workflow = parse(readFileSync(join(root, ".github/workflows/release.yml"), "utf8"));
const steps = workflow.jobs["docker-publish"].steps;

const index = (id) => steps.findIndex((step) => step.id === id);
const byId = (id) => steps[index(id)];
const removeIndex = steps.findIndex((step) => String(step.run ?? "").includes('docker buildx rm "$HUNG_BUILDER"'));

describe("release.yml Docker retry", () => {
  it("has the primary build, the hung-builder removal, the fresh builder and the retry, in that order", () => {
    const order = [index("docker-build"), removeIndex, index("buildx-retry"), index("docker-build-retry")];
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("removes the primary's builder by its setup step's output", () => {
    expect(steps[removeIndex].env.HUNG_BUILDER).toBe("${{ steps.buildx.outputs.name }}");
  });

  it("runs the removal and the fresh builder under exactly the retry's condition", () => {
    const retryIf = byId("docker-build-retry").if;
    expect(retryIf).toBe("steps.docker-build.outcome == 'failure' || steps.docker-build.outcome == 'cancelled'");
    expect(steps[removeIndex].if).toBe(retryIf);
    expect(byId("buildx-retry").if).toBe(retryIf);
  });

  it("keeps the new steps bounded and failure-tolerant", () => {
    for (const step of [steps[removeIndex], byId("buildx-retry")]) {
      expect(step["continue-on-error"]).toBe(true);
      expect(step["timeout-minutes"]).toBeGreaterThan(0);
    }
  });

  it("creates the fresh builder with the primary builder's action and options", () => {
    const primary = byId("buildx");
    const fresh = byId("buildx-retry");
    expect(fresh.uses).toBe(primary.uses);
    expect(fresh.with).toEqual(primary.with);
  });

  it("names the fresh builder in the retry, and otherwise builds exactly what the primary builds", () => {
    const { builder, ...retryWith } = byId("docker-build-retry").with;
    expect(builder).toBe("${{ steps.buildx-retry.outputs.name }}");
    expect(byId("docker-build-retry").uses).toBe(byId("docker-build").uses);
    expect(retryWith).toEqual(byId("docker-build").with);
  });
});
