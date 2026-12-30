import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { BACKEND_TYPES } from "@/backends/types";
import { trackedFiles } from "../helpers/source-files";

// Extension points HLD §4: above the two storage contracts, nothing names a storage.
const root = path.resolve(__dirname, "../..");

const OWNERS = [
  ...BACKEND_TYPES.map((t) => `src/backends/${t}/`),
  "src/ui/storage/",
  "src/backends/types.ts",
  "src/entrypoints/background.ts",
];

const NAMED = new RegExp(`(["'\`])(${BACKEND_TYPES.join("|")})\\1`);

export const namesStorage = (file: string, text: string): boolean =>
  !file.endsWith(".test.ts") &&
  !OWNERS.some((o) => file.startsWith(o)) &&
  NAMED.test(text);

const read = (file: string): string =>
  fs.readFileSync(path.join(root, file), "utf8");

describe("storage types", () => {
  it("are named only by the backends, the storage UIs and the lists of them", () => {
    const offenders = trackedFiles("src").filter((f) =>
      namesStorage(f, read(f)),
    );
    expect(offenders).toEqual([]);
  });

  it("flags a shared screen that asks for a type", () => {
    const file = "src/ui/popup/controller.svelte.ts";
    expect(namesStorage(file, 'backend === "excel"')).toBe(true);
    expect(namesStorage(file, "backend === 'google-sheets'")).toBe(true);
    expect(namesStorage(file, "an Excel tracker")).toBe(false);
  });
});
