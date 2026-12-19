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
    expect(groups[0]).toEqual({
      kind: "none",
      group: "No status",
      labels: [""],
      color: null,
    });
  });
  it("puts unknown labels last under Other", () => {
    const groups = statusOptions(schema, ["Ghosted"], false);
    expect(groups.at(-1)).toEqual({
      kind: "other",
      group: "Other",
      labels: ["Ghosted"],
      color: null,
    });
  });
  it("leaves out a category without labels", () => {
    const s = { ...schema, labels: [{ label: "Only", category: "Applied" }] };
    const groups = statusOptions(s, [], false);
    expect(groups).toEqual([
      {
        kind: "category",
        group: "Applied",
        labels: ["Only"],
        color: schema.categories.find((c) => c.name === "Applied")?.color,
      },
    ]);
  });
  it("offers a label whose category is not a board column under Other", () => {
    // every defined category is a column, so this is a category the schema lacks
    const s = {
      ...schema,
      labels: [
        { label: "Only", category: "Applied" },
        { label: "Parked", category: "Nowhere" },
      ],
    };
    const groups = statusOptions(s, [], false);
    expect(groups.map((g) => g.group)).toEqual(["Applied", "Other"]);
    expect(groups[1]?.labels).toEqual(["Parked"]);
  });
  it("offers a label with an empty category under Other, once", () => {
    const s = { ...schema, labels: [{ label: "Loose", category: "" }] };
    const groups = statusOptions(s, ["loose"], false, ["LOOSE"]);
    expect(groups).toEqual([
      { kind: "other", group: "Other", labels: ["Loose"], color: null },
    ]);
  });
});

describe("statusOptions with a selection", () => {
  it("lists a selected label found nowhere under Other", () => {
    const groups = statusOptions(schema, [], false, ["Ghost", "applied"]);
    expect(groups.at(-1)).toEqual({
      kind: "other",
      group: "Other",
      labels: ["Ghost"],
      color: null,
    });
  });
  it("does not repeat an unknown label that is also selected", () => {
    const groups = statusOptions(schema, ["Ghost"], false, ["ghost"]);
    expect(groups.at(-1)?.labels).toEqual(["Ghost"]);
  });
  it("keeps No status listed while it is selected", () => {
    expect(statusOptions(schema, [], false, [""])[0]).toEqual({
      kind: "none",
      group: "No status",
      labels: [""],
      color: null,
    });
  });
  it("tells a category named Other from the built-in group", () => {
    const s = {
      ...schema,
      categories: [
        ...schema.categories,
        { name: "Other", color: null, meaning: "" },
      ],
      labels: [...schema.labels, { label: "Odd", category: "Other" }],
      settings: { ...schema.settings, boardColumns: "Saved, Other" },
    };
    const kinds = statusOptions(s, ["Ghost"], false).map(
      (g) => `${g.kind}:${g.group}`,
    );
    expect(kinds).toContain("category:Other");
    expect(kinds).toContain("other:Other");
    const groups = statusOptions(s, ["Ghost"], false);
    expect(
      groups.find((g) => g.kind === "category" && g.group === "Other")?.labels,
    ).toContain("Odd");
    expect(groups.find((g) => g.kind === "other")?.labels).toEqual(["Ghost"]);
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
