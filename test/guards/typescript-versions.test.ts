import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { parse } from "yaml";

const root = path.resolve(__dirname, "../..");
const read = (file: string) => fs.readFileSync(path.join(root, file), "utf8");
const major = (dir: string) =>
  Number(
    (
      JSON.parse(read(`node_modules/${dir}/package.json`)) as {
        version: string;
      }
    ).version.split(".")[0],
  );

// typescript-eslint loads `typescript` and does not run on 7; type checking uses 7 from `@typescript/native`.
describe("two TypeScript versions side by side", () => {
  it("lints with 6 and has 7 for type checking", () => {
    expect(major("typescript")).toBe(6);
    expect(major("@typescript/native")).toBe(7);
  });

  // Both packages have a `tsc` command, so a bare `tsc` may be either.
  it("type checks with 7, named by its path", () => {
    const { scripts } = JSON.parse(read("package.json")) as {
      scripts: Record<string, string>;
    };
    expect(scripts.typecheck?.split(" && ")).toEqual([
      "wxt prepare",
      "node node_modules/@typescript/native/bin/tsc --noEmit",
      "svelte-check --tsgo --tsconfig ./tsconfig.svelte.json --threshold warning --fail-on-warnings",
    ]);
    for (const [name, script] of Object.entries(scripts))
      expect(script, name).not.toMatch(/(^|&& |npx )tsc\b/);
  });

  // Without the mapper TypeScript 7 does not check Svelte files.
  it("maps Svelte files over the main config", () => {
    expect(JSON.parse(read("tsconfig.svelte.json"))).toEqual({
      extends: "./tsconfig.json",
      contentMappers: [{ package: "@sveltejs/ts-content-mapper" }],
    });
  });

  it("gets no Dependabot PR for the next major of typescript", () => {
    const { updates } = parse(read(".github/dependabot.yml")) as {
      updates: { "package-ecosystem": string; ignore?: unknown[] }[];
    };
    expect(
      updates.find((u) => u["package-ecosystem"] === "npm")?.ignore,
    ).toContainEqual({
      "dependency-name": "typescript",
      "update-types": ["version-update:semver-major"],
    });
  });
});
