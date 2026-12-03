/**
 * Guards how the Dockerfile pins its Node base image.
 *
 * A tag such as `node:22-alpine` is mutable: Docker Hub repoints it at every rebuild, so two builds of one release
 * commit could start from different bases. Each FROM therefore names a full version tag plus the digest of that tag's
 * multi-platform image index. With the full version tag (not `22-alpine`) each Dependabot docker PR names the Node
 * version it moves to, and the pin keeps updating even where Dependabot suppresses digest-only refreshes of an
 * unchanged versioned tag (an experiment in dependabot-core). Dependabot rewrites only literal FROM lines, so the
 * image may not come from an ARG, and the base.name label names the Node line, which no Node patch or minor bump moves.
 */

import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dockerfile = readFileSync(join(root, "Dockerfile"), "utf8");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

const lines = dockerfile.split(/\r?\n/);
// Every FROM instruction, however written; each must also parse below, so an unusual form fails instead of vanishing.
const fromLines = lines.filter((line) => /^\s*FROM\s/i.test(line));
// `FROM [--platform=…] <image> [AS <name>]`, one per stage.
const froms = fromLines
  .map((line) => line.match(/^\s*FROM\s+(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?\s*$/i))
  .filter(Boolean)
  .map(([, image, stage]) => ({ image, stage }));
// A FROM that names a stage declared on an EARLIER FROM builds on it and pulls nothing; Docker resolves no forward
// reference, so a name matching only a later stage is an image pull. Stage names are case-insensitive.
const external = froms.filter(
  (from, i) =>
    !froms.slice(0, i).some((earlier) => earlier.stage && earlier.stage.toLowerCase() === from.image.toLowerCase()),
);

const PINNED = /^node:(\d+)\.(\d+)\.(\d+)-alpine@sha256:[0-9a-f]{64}$/;

describe("Dockerfile base image pin", () => {
  it("finds the two stages that pull the base image", () => {
    expect(froms).toHaveLength(fromLines.length);
    expect(froms.length).toBeGreaterThanOrEqual(2);
    expect(external.length).toBeGreaterThanOrEqual(2);
  });

  it("pins every pulled base to a full Node version tag and an image digest", () => {
    for (const { image } of external) {
      expect(image).not.toMatch(/\$/);
      expect(image).toMatch(PINNED);
    }
  });

  it("pulls the same pinned base in every stage", () => {
    // The production stage runs the builder's node_modules and dist, so both stages must run one Node build.
    expect(new Set(external.map((from) => from.image)).size).toBe(1);
  });

  it("labels the base with the pinned Node line", () => {
    const [, major] = external[0].image.match(PINNED);
    const label = dockerfile.match(/^LABEL org\.opencontainers\.image\.base\.name="([^"]+)"$/m);
    expect(label?.[1]).toBe(`node:${major}-alpine`);
  });

  it("pins a Node version that satisfies package.json engines", () => {
    const floor = pkg.engines.node.match(/^>=(\d+)\.(\d+)\.(\d+)$/);
    expect(floor).not.toBeNull();
    const pinned = external[0].image.match(PINNED).slice(1, 4).map(Number);
    const wanted = floor.slice(1, 4).map(Number);
    const cmp = pinned.findIndex((part, i) => part !== wanted[i]);
    expect(cmp === -1 || pinned[cmp] > wanted[cmp]).toBe(true);
  });
});
