import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { findStyleViolations } from "../../../tools/style-rules";

describe("shared stylesheets", () => {
  for (const file of ["base.css", "components.css"])
    it(`${file} takes every value from tokens`, () => {
      const path = `src/ui/styles/${file}`;
      expect(findStyleViolations(path, readFileSync(path, "utf8"))).toEqual([]);
    });
});
