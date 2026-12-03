/**
 * Guards the native per-platform Docker build in release.yml, which no PR CI run exercises: it only runs on a release.
 *
 * linux/arm64 used to build under QEMU on the x64 runner, where its `npm ci` crashed with "uncaught target signal 4"
 * on about half of all releases (4.2.16 and 4.2.18 shipped no image). docker-build now builds each platform on a
 * runner of its own architecture and hands the result to docker-publish as an OCI archive, which assembles, scans and
 * only then promotes it. These tests fail if a later edit brings QEMU back, builds a platform on the wrong runner,
 * pushes from a build job before the scan, or lets the hand-off names drift between the two jobs.
 */

import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { parse } from "yaml";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = readFileSync(join(root, ".github/workflows/release.yml"), "utf8");
const workflow = parse(source);
const build = workflow.jobs["docker-build"];
const publish = workflow.jobs["docker-publish"];
const matrix = build.strategy.matrix.include;

const step = (job, predicate) => {
  const found = job.steps.filter(predicate);
  expect(found).toHaveLength(1);
  return found[0];
};
const usesAction = (name) => (s) => String(s.uses ?? "").startsWith(`${name}@`);
const runIncludes = (text) => (s) => String(s.run ?? "").includes(text);

describe("release.yml native Docker build", () => {
  it("emulates nothing: no job sets up QEMU", () => {
    for (const job of Object.values(workflow.jobs)) {
      for (const s of job.steps ?? []) {
        expect(String(s.uses ?? "")).not.toMatch(/setup-qemu-action/);
      }
    }
  });

  it("builds exactly linux/amd64 and linux/arm64, each on a runner of its own architecture", () => {
    expect(matrix.map((m) => m.platform).sort()).toEqual(["linux/amd64", "linux/arm64"]);
    for (const m of matrix) {
      const armRunner = /-arm$/.test(m.runner);
      expect(armRunner).toBe(m.platform === "linux/arm64");
      expect(m.slug).toBe(m.platform.replace("/", "-"));
    }
    expect(build["runs-on"]).toBe("${{ matrix.runner }}");
    expect(build.strategy["fail-fast"]).toBe(false);
  });

  it("builds only the matrix platform, into an archive rather than a registry", () => {
    const b = step(build, usesAction("docker/build-push-action"));
    expect(b.with.platforms).toBe("${{ matrix.platform }}");
    expect(b.with.push).toBeUndefined();
    expect(b.with.outputs).toBe("type=oci,dest=${{ runner.temp }}/image.tar");
    expect(b.with.provenance).toBe(true);
    expect(b.with.sbom).toBe(true);
    expect(b["timeout-minutes"]).toBeGreaterThan(0);
  });

  it("gives each platform its own build cache scope", () => {
    const b = step(build, usesAction("docker/build-push-action"));
    expect(b.with["cache-from"]).toContain("scope=release-${{ matrix.slug }}");
    expect(b.with["cache-to"]).toContain("scope=release-${{ matrix.slug }}");
  });

  it("uploads the archive the build wrote, under the name docker-publish downloads", () => {
    const b = step(build, usesAction("docker/build-push-action"));
    const up = step(build, usesAction("actions/upload-artifact"));
    expect(b.with.outputs).toBe(`type=oci,dest=${up.with.path}`);
    expect(up.with.name).toBe("docker-image-${{ matrix.slug }}");
    expect(up.with["if-no-files-found"]).toBe("error");

    const down = step(publish, usesAction("actions/download-artifact"));
    expect(down.with.pattern).toBe("docker-image-*");
    expect(down.with["merge-multiple"]).toBeUndefined();
    expect(step(publish, runIncludes("skopeo copy")).env.IMAGES).toBe(down.with.path);
  });

  it("publishes only after both builds, and assembles every built platform with digests preserved", () => {
    expect(publish.needs).toContain("docker-build");
    // A status function here (always(), !cancelled(), failure()) would let the publish job run after a failed build.
    expect(publish.if).not.toMatch(/always\(|cancelled\(|failure\(/);
    const assemble = step(publish, runIncludes("skopeo copy"));
    expect(assemble.run).toContain("--preserve-digests");
    expect(assemble.run).toContain("docker buildx imagetools create -t localhost:5000/mcp-wordpress:scan");
    const loop = assemble.run.match(/for slug in ([^;]+);/);
    expect(loop).not.toBeNull();
    expect(loop[1].trim().split(/\s+/).sort()).toEqual(matrix.map((m) => m.slug).sort());
    expect(assemble.run).toContain("docker-image-${slug}/image.tar");
  });

  it("checks every built platform is in the scan image, and scans each one before the promote step", () => {
    const confirm = step(publish, (s) => String(s.name ?? "").includes("Confirm the Scan Image Exists"));
    const want = confirm.run.match(/for want in ([^;]+);/);
    expect(want).not.toBeNull();
    // The missing-platform branch must fail the step, not just report.
    expect(confirm.run).toMatch(/\*\)\s*\n\s*echo "::error[^\n]*has no \$\{want\} image[^\n]*\n\s*exit 1\n/);
    expect(want[1].trim().split(/\s+/).sort()).toEqual(matrix.map((m) => m.platform).sort());

    const promoteIndex = publish.steps.findIndex(runIncludes('docker buildx imagetools create "${tag_args[@]}"'));
    expect(promoteIndex).toBeGreaterThan(0);
    // No condition on the promote step: with one, it could run after a failed scan.
    expect(publish.steps[promoteIndex].if).toBeUndefined();
    expect(publish.steps[promoteIndex].run).toContain(
      'docker buildx imagetools create "${tag_args[@]}" localhost:5000/mcp-wordpress:scan',
    );
    expect(publish["continue-on-error"]).toBeUndefined();
    for (const m of matrix) {
      const scanIndex = publish.steps.findIndex(
        (s) => usesAction("aquasecurity/trivy-action")(s) && s.env?.TRIVY_PLATFORM === m.platform,
      );
      expect(scanIndex).toBeGreaterThan(publish.steps.indexOf(confirm));
      // The scans must read the tag the promote step copies, not some other image.
      expect(publish.steps[scanIndex].with["image-ref"]).toBe("localhost:5000/mcp-wordpress:scan");
      // A finding must stop the job: the scan fails on HIGH/CRITICAL and nothing lets the job carry on past it.
      const scan = publish.steps[scanIndex];
      expect(String(scan.with["exit-code"])).toBe("1");
      expect(scan.with["scan-type"]).toBe("image");
      const severities = String(scan.with.severity)
        .split(",")
        .map((v) => v.trim());
      expect(severities).toEqual(expect.arrayContaining(["HIGH", "CRITICAL"]));
      expect(scan["continue-on-error"]).toBeUndefined();
      // Deliberately strict: any condition here, even always() or a platform guard, can skip the gate.
      expect(scan.if).toBeUndefined();
      // Inputs that drop findings before the exit code sees them.
      expect(String(scan.with["ignore-unfixed"] ?? "false")).toBe("false");
      expect(scan.with.trivyignores).toBeUndefined();
      expect(scanIndex).toBeLessThan(promoteIndex);
    }
  });

  it("reports a failed build in the post-release summary", () => {
    const post = workflow.jobs["post-release"];
    expect(post.needs).toContain("docker-build");
    const failure = step(post, (s) => String(s.name ?? "").includes("Failure Notification"));
    expect(failure.if).toContain("needs.docker-build.result == 'failure'");
  });

  it("keeps Docker Hub credentials out of the build jobs", () => {
    expect(build.steps.some(usesAction("docker/login-action"))).toBe(false);
    expect(JSON.stringify(build)).not.toMatch(/secrets\./);
  });
});
