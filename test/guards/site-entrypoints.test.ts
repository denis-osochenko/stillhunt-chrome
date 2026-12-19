import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SITES } from "@/sites/catalog";
import { adapterById } from "@/sites/registry";

const root = path.resolve(__dirname, "../..");

describe("site entrypoints", () => {
  it("has at least one site", () => {
    expect(SITES.length).toBeGreaterThan(0);
  });

  for (const site of SITES) {
    describe(site.id, () => {
      it("has an adapter with the same id", () => {
        expect(adapterById(site.id)?.id).toBe(site.id);
      });

      it("has a content script whose matches equal the origins", () => {
        const file = path.join(root, `src/entrypoints/${site.id}.content.ts`);
        expect(fs.existsSync(file)).toBe(true);
        const m = /matches:\s*\[([^\]]*)\]/.exec(fs.readFileSync(file, "utf8"));
        const literal = [...(m?.[1] ?? "").matchAll(/"([^"]+)"/g)].map(
          (x) => x[1],
        );
        expect(literal).toEqual([...site.origins]);
      });

      it("names its built script after the id", () => {
        expect(site.script).toBe(`content-scripts/${site.id}.js`);
      });
    });
  }
});
