import { describe, expect, it } from "vitest";
import { SEED_CATEGORIES, categoriesTable } from "./categories";
import { SEED_LABELS } from "./labels";
import { statusesTable } from "./tabs";
import { parseTracker, SchemaError } from "./parse";

const H = ["Company", "Title", "Link", "Status", "Added on", "Extra"];

describe("parseTracker", () => {
  it("parses rows, skipping blanks but counting them", () => {
    const r = parseTracker({
      main: [
        H,
        ["Acme", "Dev", "", "Applied", 46345, " x "],
        [null, "", ""],
        ["Beta", "QA", "http://l", "Weird, Saved", "2026-01-02"],
      ],
      statuses: statusesTable(SEED_LABELS),
      categories: categoriesTable(SEED_CATEGORIES),
    });
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({
      company: "Acme",
      addedOn: "2026-11-19",
      status: ["Applied"],
      extra: { Extra: "x" },
    });
    expect(r.rows[0]?.link).toBeUndefined();
    expect(r.rows[1]?.ref.rowNumber).toBe(4);
    expect(r.rows[1]?.extra).toEqual({ Extra: "" });
    expect(r.rows[1]?.ref.key).toBe("beta\u0000qa");
    expect(r.unknownLabels).toEqual(["Weird"]);
    expect(r.missingColumns).toContain("Notes");
  });
  it("throws without Title", () => {
    expect(() => parseTracker({ main: [["Company", "Status"]] })).toThrow(
      SchemaError,
    );
    try {
      parseTracker({ main: [["Company"]] });
    } catch (e) {
      expect((e as SchemaError).code).toBe("SchemaInvalid");
    }
  });
  it("missing Status gives empty status", () => {
    const r = parseTracker({
      main: [
        ["Company", "Title"],
        ["A", "B"],
      ],
    });
    expect(r.rows[0]?.status).toEqual([]);
    expect(r.missingColumns).toContain("Status");
  });
  it("settings and custom labels", () => {
    const r = parseTracker({
      main: [
        ["Company", "Title", "Status"],
        ["A", "B", "Phone chat, phone CHAT, Nope"],
      ],
      statuses: [
        ["Label", "Category", "Color"],
        ["Phone chat", "Offer", ""],
      ],
      categories: [
        ["Category", "Color", "Meaning"],
        ["Offer", "", ""],
      ],
      settings: [
        ["Key", "Value"],
        ["Status mode", "History"],
      ],
    });
    expect(r.schema.statusMode).toBe("history");
    expect(r.schema.labels).toEqual([
      { label: "Phone chat", category: "Offer" },
    ]);
    expect(r.unknownLabels).toEqual(["Nope"]);
    expect(r.schema.columns).toEqual({ Company: 0, Title: 1, Status: 2 });
  });
  it("reads categories from the Categories table; none without it", () => {
    const main = [
      ["Company", "Title", "Status"],
      ["A", "B", "Offer"],
    ];
    const r = parseTracker({
      main,
      categories: categoriesTable([
        { name: "Offer", color: "#00FF00", meaning: "m" },
      ]),
    });
    expect(r.schema.categories).toEqual([
      { name: "Offer", color: "#00FF00", meaning: "m" },
    ]);
    expect(parseTracker({ main }).schema.categories).toEqual([]);
    expect(parseTracker({ main }).schema.labels).toEqual([]);
  });
  it("two extra columns with the same header are both read", () => {
    const r = parseTracker({
      main: [
        ["Company", "Title", "Notes2", "Notes2"],
        ["A", "B", "first", "second"],
      ],
    });
    expect(r.rows[0]?.extra).toEqual({
      Notes2: "first",
      "Notes2 (2)": "second",
    });
  });
  it("a __proto__ header survives a JSON round trip", () => {
    const r = parseTracker({
      main: [
        ["Company", "Title", "__proto__"],
        ["A", "B", "x"],
      ],
    });
    const extra = r.rows[0]?.extra;
    expect(Object.getPrototypeOf(extra as object)).toBe(Object.prototype);
    const parsed = JSON.parse(JSON.stringify(extra)) as Record<string, unknown>;
    expect(Object.hasOwn(parsed, "__proto__")).toBe(true);
    expect(parsed["__proto__"]).toBe("x");
    expect(Object.hasOwn(Object.prototype, "x")).toBe(false);
  });
  it("dedups unknown labels across rows ignoring inner spaces", () => {
    const r = parseTracker({
      main: [
        ["Company", "Title", "Status"],
        ["A", "B", "Foo  bar"],
        ["C", "D", "foo bar"],
      ],
    });
    expect(r.unknownLabels).toEqual(["Foo  bar"]);
  });
  it("dedups unknown labels across rows case-insensitively", () => {
    const r = parseTracker({
      main: [
        ["Company", "Title", "Status"],
        ["A", "B", "Foo"],
        ["C", "D", "foo"],
      ],
    });
    expect(r.unknownLabels).toEqual(["Foo"]);
  });
});
