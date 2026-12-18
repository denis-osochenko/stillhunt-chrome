import { describe, expect, it } from "vitest";
import { SEED_CATEGORIES } from "../../../tracker/categories";
import { SEED_LABELS } from "../../../tracker/labels";
import { SEED_SETTINGS } from "../../../tracker/settings";
import type { TrackerSchema } from "../../../tracker/types";
import { passesStatus, statusFilterLabel, statusOptions } from "./statuses";

const schema: TrackerSchema = {
  columns: {},
  extraHeaders: [],
  statusMode: "single",
  labels: [...SEED_LABELS],
  categories: [...SEED_CATEGORIES],
  settings: { ...SEED_SETTINGS },
};

describe("passesStatus", () => {
  it("passes everything when nothing is selected", () => {
    expect(passesStatus([], "Applied")).toBe(true);
    expect(passesStatus([], "")).toBe(true);
  });
  it("matches case-insensitively", () => {
    expect(passesStatus(["Applied"], "applied")).toBe(true);
    expect(passesStatus(["applied"], "Applied")).toBe(true);
    expect(passesStatus(["Applied"], "Saved")).toBe(false);
  });
  it('"" matches a row without status only', () => {
    expect(passesStatus([""], "")).toBe(true);
    expect(passesStatus([""], "Applied")).toBe(false);
    expect(passesStatus(["Applied"], "")).toBe(false);
  });
  it("matches any of several", () => {
    expect(passesStatus(["Saved", "Offer"], "Offer")).toBe(true);
  });
});

describe("statusOptions", () => {
  it("lists the Statuses labels by category in board order, no empty groups", () => {
    const groups = statusOptions(schema, [], false);
    expect(groups.length).toBeGreaterThan(0);
    expect(groups.every((g) => g.labels.length > 0)).toBe(true);
    expect(groups.map((g) => g.group)).not.toContain("No status");
    expect(groups.flatMap((g) => g.labels).sort()).toEqual(
      SEED_LABELS.filter((l) =>
        SEED_CATEGORIES.some((c) => c.name === l.category),
      )
        .map((l) => l.label)
        .sort(),
    );
    expect(groups[0]?.labels).toContain("Saved");
  });
  it("puts No status first when a row has none", () => {
    const groups = statusOptions(schema, [], true);
    expect(groups[0]).toEqual({ group: "No status", labels: [""] });
  });
  it("puts unknown labels last under Other", () => {
    const groups = statusOptions(schema, ["Ghosted"], false);
    expect(groups.at(-1)).toEqual({ group: "Other", labels: ["Ghosted"] });
  });
  it("leaves out a category without labels", () => {
    const s = { ...schema, labels: [{ label: "Only", category: "Applied" }] };
    const groups = statusOptions(s, [], false);
    expect(groups).toEqual([{ group: "Applied", labels: ["Only"] }]);
  });
});

describe("statusFilterLabel", () => {
  it("reads", () => {
    expect(statusFilterLabel([])).toBe("Any status");
    expect(statusFilterLabel(["Applied"])).toBe("Applied");
    expect(statusFilterLabel([""])).toBe("No status");
    expect(statusFilterLabel(["A", "B", ""])).toBe("3 statuses");
  });
});
