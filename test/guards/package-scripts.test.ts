import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { DEFAULT_EXCLUDE, PERF_INCLUDE } from "@@/vitest.include";

const readJson = (file: string): unknown =>
  JSON.parse(
    fs.readFileSync(path.resolve(__dirname, "..", "..", file), "utf8"),
  );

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
    expect(pkg.scripts["release:preview"]).toBe(
      "git-cliff --unreleased --bump --strip all",
    );
    expect(pkg.scripts.coverage).toBe("vitest run --coverage");
    expect(pkg.scripts.e2e).toBe("playwright test");
    expect(pkg.scripts["test:live"]).toBe(
      "vitest run --config vitest.live.config.ts",
    );
  });
});

describe("live run", () => {
  // The suite imports `@/…`; without the plugin it fails to load, even to skip.
  it("resolves the source imports, like the other configs", () => {
    for (const config of ["vitest.live.config.ts", "vitest.perf.config.ts"])
      expect(
        fs.readFileSync(path.resolve(__dirname, "..", "..", config), "utf8"),
        config,
      ).toMatch(/plugins: \[WxtVitest\(\)/);
  });
});

describe("package scripts", () => {
  // A fresh clone has no .wxt/ (generated types and tsconfig), and Vitest
  // cannot transform any file without it. `npm ci && npm test` must work.
  it("generates .wxt/ on install", () => {
    expect(pkg.scripts.postinstall).toBe("wxt prepare");
  });

  // A Svelte update that deprecates syntax we use shows up as a failed check, not as unread output.
  it("fails the type check on Svelte warnings", () => {
    expect(pkg.scripts.typecheck).toContain("--fail-on-warnings");
  });

  // The one-off tracker conversion is done; none of it stays in the repo.
  it("has no migration tooling", () => {
    expect(
      Object.keys(pkg.scripts).filter((s) => s.startsWith("migrate")),
    ).toEqual([]);
    expect(
      fs.existsSync(path.resolve(__dirname, "..", "..", "tools", "migrate-v1")),
    ).toBe(false);
  });
});

describe("perf run", () => {
  // The perf budget fails by a few ms on a busy machine, so it runs on purpose
  // (`npm run perf`), never in the default run or coverage. Assert on the
  // exported lists: importing vitest.config.ts from a test breaks CI teardown
  // (see the comment in vitest.include.ts).
  it("has its own script and config", () => {
    expect(pkg.scripts.perf).toBe("vitest run --config vitest.perf.config.ts");
    expect(
      fs.existsSync(
        path.resolve(__dirname, "..", "..", "vitest.perf.config.ts"),
      ),
    ).toBe(true);
  });

  it("covers the board perf test and excludes it from the default run", () => {
    expect(PERF_INCLUDE).toEqual(["src/**/*.perf.test.ts"]);
    // The glob matches the perf test's path: `**` spans directories, `*` one.
    const globToRegExp = (glob: string): RegExp =>
      new RegExp(
        `^${glob
          .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
          .replace(/\*\*/g, "\u0000")
          .replace(/\*/g, "[^/]*")
          .replace(/\u0000/g, ".*")}$`,
      );
    expect(
      PERF_INCLUDE.some((g) =>
        globToRegExp(g).test("src/ui/board/Board.perf.test.ts"),
      ),
    ).toBe(true);
    expect(DEFAULT_EXCLUDE).toContain("src/**/*.perf.test.ts");
  });
});
