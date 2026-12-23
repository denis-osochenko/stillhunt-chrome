import { describe, expect, it } from "vitest";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { SEED_LABELS } from "@/tracker/labels";
import { parseDocument } from "@/backends/ops/table-ops";
import { seedDocument } from "./seed";

describe("seedDocument", () => {
  it("holds the four tabs: the standard columns, the seed labels and categories, the settings", () => {
    const { tables } = seedDocument("single");
    expect(tables.main[0]).toEqual([...STANDARD_COLUMNS]);
    expect(tables.main.length).toBe(1);
    expect(tables.statuses.slice(1).map((r) => r[0])).toEqual(
      SEED_LABELS.map((l) => l.label),
    );
    expect(tables.categories.length).toBeGreaterThan(1);
    expect(tables.settings.some((r) => r[0] === "Status mode")).toBe(true);
  });

  it("reads back as an empty tracker with the single status mode", () => {
    const { schema, rows } = parseDocument(seedDocument("single"));
    expect(rows).toEqual([]);
    expect(schema.statusMode).toBe("single");
  });

  it("history mode is stored in the Settings tab", () => {
    const { schema } = parseDocument(seedDocument("history"));
    expect(schema.statusMode).toBe("history");
  });

  it("carries our colour rules and the formatting version", () => {
    const doc = seedDocument("single");
    expect(doc.rules.some((r) => r.ours)).toBe(true);
    expect(doc.tables.settings.some((r) => r[0] === "Formatting version")).toBe(
      true,
    );
  });
});
