import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(__dirname, "../..");

// Transitive packages with published advisories, and the first version without them.
const firstPatched: [name: string, version: string][] = [
  ["domutils", "4.1.0"],
  ["minimatch", "11.0.25"],
];

const { packages } = JSON.parse(
  fs.readFileSync(path.join(root, "package-lock.json"), "utf8"),
) as {
  packages: Record<string, { version: string }>;
};

const isOlder = (a: string, b: string) =>
  a.localeCompare(b, "en", { numeric: true }) < 0;

describe("the lockfile holds no transitive package with a fixed advisory", () => {
  it.each(firstPatched)("every %s is at least %s", (name, patched) => {
    const outdated = Object.entries(packages)
      .filter(([where]) => where.endsWith(`node_modules/${name}`))
      .filter(([, { version }]) => isOlder(version, patched))
      .map(([where, { version }]) => `${where}@${version}`);

    expect(outdated).toEqual([]);
  });
});
