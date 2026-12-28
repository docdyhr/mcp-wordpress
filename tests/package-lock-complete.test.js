/**
 * Guards that every dependency a package in package-lock.json declares can be found there by name.
 *
 * Dependabot's lockfile for semantic-release 26.0.3 (#507) dropped `@semantic-release/commit-analyzer`, a direct
 * dependency of semantic-release. `npm ci` accepted it on Node 22 and 24, the versions CI runs, and rejected it on
 * Node 26 with "Missing: … from lock file", so main stayed green while a clean install failed. This check reads the
 * lockfile alone, so its result does not depend on the Node or npm version that runs it.
 *
 * It compares names, not versions: `overrides` deliberately resolve some packages outside the declared range. A dropped
 * nested entry therefore passes when another version of the package is hoisted above it.
 */

import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const lock = JSON.parse(readFileSync(join(root, "package-lock.json"), "utf8"));

/** Node's lookup: `<dir>/node_modules/<name>` in the package's own directory, then in each directory above it. */
const resolves = (packages, from, name) => {
  for (let dir = from; ; dir = dir.slice(0, Math.max(dir.lastIndexOf("/"), 0))) {
    if (Object.hasOwn(packages, dir ? `${dir}/node_modules/${name}` : `node_modules/${name}`)) return true;
    if (!dir) return false;
  }
};

/** Every `<package> -> <dependency>` with no lock entry. Optional and peer dependencies are not checked. */
const missingEntries = (packages) =>
  Object.entries(packages).flatMap(([path, entry]) =>
    Object.keys({ ...entry.dependencies, ...(path === "" ? entry.devDependencies : {}) })
      .filter((name) => !Object.hasOwn(entry.optionalDependencies ?? {}, name))
      .filter((name) => !resolves(packages, path, name))
      .map((name) => `${path || "(root)"} -> ${name}`),
  );

describe("package-lock.json completeness", () => {
  it("reads a lockfile that lists its packages", () => {
    expect(lock.lockfileVersion).toBeGreaterThanOrEqual(2);
    expect(Object.keys(lock.packages).length).toBeGreaterThan(100);
  });

  it("has an entry named for every declared dependency", () => {
    expect(missingEntries(lock.packages)).toEqual([]);
  });

  it("finds nested and hoisted entries, and reports one present only under a sibling", () => {
    const packages = {
      "": { dependencies: { a: "1" }, devDependencies: { "@s/b": "1" } },
      "node_modules/a": { dependencies: { nested: "1", "@s/b": "1", sibling: "1" } },
      "node_modules/a/node_modules/nested": {},
      "node_modules/@s/b": { dependencies: { opt: "1" }, optionalDependencies: { opt: "1" } },
      "node_modules/@s/b/node_modules/sibling": {},
    };
    expect(missingEntries(packages)).toEqual(["node_modules/a -> sibling"]);
  });
});
