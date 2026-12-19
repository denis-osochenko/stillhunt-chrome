import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { trackedFiles } from "../helpers/source-files";

const root = path.resolve(__dirname, "../..");
const ALLOWED = new Set([
  "src/config.ts",
  "src/config.test.ts",
  "test/guards/product-name.test.ts",
]);

export function mentionsProductName(file: string, text: string): boolean {
  if (ALLOWED.has(file)) return false;
  return text.includes("Stillhunt");
}

describe("product name", () => {
  it("appears only in src/config.ts (and its test)", () => {
    const offenders = ["src", "tools"]
      .flatMap((d) => trackedFiles(d))
      .filter((f) => /\.(ts|js|css|html|svelte|json)$/.test(f))
      .filter((f) =>
        mentionsProductName(f, fs.readFileSync(path.join(root, f), "utf8")),
      );
    expect(offenders).toEqual([]);
  });

  it("flags any other file that names the product", () => {
    expect(mentionsProductName("src/content/page.ts", "Stillhunt")).toBe(true);
  });
});
