import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const readJson = (file: string): unknown =>
  JSON.parse(fs.readFileSync(path.resolve(__dirname, "..", file), "utf8"));

const pkg = readJson("package.json") as {
  name: string;
  license: string;
  engines: { node: string };
  scripts: Record<string, string>;
};
const lock = readJson("package-lock.json") as {
  name: string;
  packages: Record<string, { name?: string }>;
};

describe("package name", () => {
  // branding.md §1: lower case `stillhunt` is the identifier form of the name.
  it("is stillhunt in package.json and package-lock.json", () => {
    expect(pkg.name).toBe("stillhunt");
    expect(lock.name).toBe("stillhunt");
    expect(lock.packages[""]?.name).toBe("stillhunt");
  });
});

describe("package metadata", () => {
  it("declares the licence, engines and release scripts", () => {
    expect(pkg.license).toBe("PolyForm-Noncommercial-1.0.0");
    expect(pkg.engines.node).toBe(">=22.9");
    expect(pkg.scripts.zip).toBe("WXT_RELEASE=1 wxt zip");
    expect(pkg.scripts.coverage).toBe("vitest run --coverage");
    expect(pkg.scripts.e2e).toBe("playwright test");
    expect(pkg.scripts["test:live"]).toBe(
      "vitest run --config vitest.live.config.ts",
    );
  });
});

describe("package scripts", () => {
  // A fresh clone has no .wxt/ (generated types and tsconfig), and Vitest
  // cannot transform any file without it. `npm ci && npm test` must work.
  it("generates .wxt/ on install", () => {
    expect(pkg.scripts.postinstall).toBe("wxt prepare");
  });

  // The one-off tracker conversion is done; none of it stays in the repo.
  it("has no migration tooling", () => {
    expect(
      Object.keys(pkg.scripts).filter((s) => s.startsWith("migrate")),
    ).toEqual([]);
    expect(
      fs.existsSync(path.resolve(__dirname, "..", "tools", "migrate-v1")),
    ).toBe(false);
  });
});
