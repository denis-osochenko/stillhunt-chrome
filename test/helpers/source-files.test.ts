import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { trackedFiles } from "./source-files";

const root = path.resolve(__dirname, "..", "..");

describe("trackedFiles", () => {
  it("lists tracked files under a directory", () => {
    expect(trackedFiles("src")).toContain("src/config.ts");
  });

  it("ignores an untracked file created under src", () => {
    const probe = path.join(root, "src", "__untracked_probe__.ts");
    try {
      fs.writeFileSync(probe, "export {};\n");
      expect(trackedFiles("src")).not.toContain("src/__untracked_probe__.ts");
    } finally {
      fs.rmSync(probe, { force: true });
    }
  });
});
