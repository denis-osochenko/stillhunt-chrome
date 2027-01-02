import { describe, expect, it } from "vitest";
import { SEED_CATEGORIES, categoriesTable } from "@/tracker/categories";
import { SEED_LABELS } from "@/tracker/labels";
import type { Cell } from "@/tracker/parse";
import { settingsTable, statusesTable } from "@/tracker/tabs";
import type { LabelDef } from "@/tracker/types";
import { appendStatuses, withNewStatus, withoutAdded } from "./status-ops";
import type { TrackerDocument } from "./table-ops";

const SCREEN: LabelDef = { label: "Phone screen", category: "In progress" };

function makeDoc(
  statuses: Cell[][] = statusesTable(SEED_LABELS),
  main: Cell[][] = [["Acme", "Eng", "Applied"]],
): TrackerDocument {
  return {
    tables: {
      main: [["Company", "Title", "Status"], ...main],
      statuses,
      settings: settingsTable({ statusMode: "single" }),
      categories: categoriesTable(SEED_CATEGORIES),
    },
    rules: [],
  };
}

const HEADER = ["Label", "Category"];

function deepFreeze<T>(o: T): T {
  if (typeof o === "object" && o !== null && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

describe("appendStatuses", () => {
  it("adds the rows after the last row that holds anything", () => {
    const table = [HEADER, ["A", ""], ["", "", "note"], ["", ""], []];
    expect(appendStatuses(table, [SCREEN])).toEqual([
      HEADER,
      ["A", ""],
      ["", "", "note"],
      ["Phone screen", "In progress"],
      [],
    ]);
  });

  it("fills blank rows first and then grows, without mutating the table", () => {
    const table = deepFreeze<Cell[][]>([HEADER, ["", ""]]);
    expect(
      appendStatuses(table, [SCREEN, { label: "Call", category: "" }]),
    ).toEqual([HEADER, ["Phone screen", "In progress"], ["Call", ""]]);
  });

  it("changes nothing without rows to add", () => {
    const table = [HEADER, ["A", ""], ["", ""]];
    expect(appendStatuses(table, [])).toEqual(table);
  });
});

describe("withNewStatus (any-status HLD §3.1)", () => {
  it("adds nothing without a category to add under", () => {
    const doc = makeDoc();
    expect(withNewStatus(doc, "Phone screen", undefined)).toEqual({ doc });
    expect(withNewStatus(doc, "Phone screen", undefined).doc).toBe(doc);
  });

  it("adds nothing when the list has the status, under any category", () => {
    const doc = makeDoc([HEADER, ["Phone Screen", "Closed"]]);
    const out = withNewStatus(doc, "  phone   screen ", "In progress");
    expect(out.added).toBeUndefined();
    expect(out.doc).toBe(doc);
  });

  it("appends a status the list lacks, cleaned, with the category as the Categories tab spells it", () => {
    const doc = deepFreeze(makeDoc());
    const out = withNewStatus(doc, "  Phone   screen ", " in PROGRESS ");
    expect(out.added).toEqual(SCREEN);
    expect(out.doc).not.toBe(doc);
    expect(out.doc.tables.statuses).toEqual([
      ...statusesTable(SEED_LABELS),
      ["Phone screen", "In progress"],
    ]);
  });

  it.each(["Gone", ""])(
    "stores an empty category when the Categories tab has no %j",
    (category) => {
      const out = withNewStatus(makeDoc(), "Phone screen", category);
      expect(out.added).toEqual({ label: "Phone screen", category: "" });
      expect(out.doc.tables.statuses.at(-1)).toEqual(["Phone screen", ""]);
    },
  );

  it("adds a status that the list only holds as an entry it does not read", () => {
    const doc = makeDoc([HEADER, ["Phone\nscreen", ""]]);
    expect(withNewStatus(doc, "Phone screen", "In progress").added).toEqual(
      SCREEN,
    );
  });

  it.each([
    ["missing", [] as Cell[][]],
    ["blank", [["", ""], [""]] as Cell[][]],
  ])("appends to the seed list when the tab is %s", (_, statuses) => {
    const out = withNewStatus(makeDoc(statuses), "Phone screen", "In progress");
    expect(out.doc.tables.statuses).toEqual([
      ...statusesTable(SEED_LABELS),
      ["Phone screen", "In progress"],
    ]);
  });

  it("adds nothing for a seed status on a blank tab", () => {
    const doc = makeDoc([]);
    const out = withNewStatus(doc, "applied", "Applied");
    expect(out.added).toBeUndefined();
    expect(out.doc).toBe(doc);
  });

  it("appends a seed status to a tab that has only its header", () => {
    const out = withNewStatus(makeDoc([HEADER]), "Applied", "Applied");
    expect(out.doc.tables.statuses).toEqual([HEADER, ["Applied", "Applied"]]);
  });
});

describe("withoutAdded (any-status HLD §3.3)", () => {
  const listed = (...after: Cell[][]): Cell[][] => [
    HEADER,
    ["Applied", "Applied"],
    ["Phone screen", "In progress"],
    ...after,
  ];

  it("empties the row and leaves it in the table", () => {
    const doc = deepFreeze(makeDoc(listed()));
    expect(withoutAdded(doc, SCREEN).tables.statuses).toEqual([
      HEADER,
      ["Applied", "Applied"],
      ["", ""],
    ]);
  });

  it("finds the row above blank ones and compares name and category folded", () => {
    const doc = makeDoc([
      HEADER,
      [" phone  SCREEN ", "in progress", ""],
      ["", ""],
    ]);
    expect(withoutAdded(doc, SCREEN).tables.statuses).toEqual([
      HEADER,
      ["", "", ""],
      ["", ""],
    ]);
  });

  it("empties a row without a category, stored as one cell", () => {
    const doc = makeDoc([HEADER, ["Phone screen"]]);
    const out = withoutAdded(doc, { label: "Phone screen", category: "" });
    expect(out.tables.statuses).toEqual([HEADER, ["", ""]]);
  });

  it.each<[string, Cell[][]]>([
    ["another status is below it", listed(["Call", ""])],
    ["a row below it holds only a note", listed(["", "", "note"])],
    ["the category changed", [HEADER, ["Phone screen", "Closed"]]],
    ["the category was cleared", [HEADER, ["Phone screen", ""]]],
    ["the name changed", [HEADER, ["Phone call", "In progress"]]],
    [
      "a third column holds a note",
      [HEADER, ["Phone screen", "In progress", "ask Ann"]],
    ],
    ["the tab is gone", []],
    ["only the header is left", [HEADER]],
  ])("keeps the status when %s", (_, statuses) => {
    const doc = makeDoc(statuses);
    expect(withoutAdded(doc, SCREEN)).toBe(doc);
  });

  it("never empties the header", () => {
    const doc = makeDoc([HEADER]);
    expect(withoutAdded(doc, { label: "Label", category: "Category" })).toBe(
      doc,
    );
  });

  it.each([
    ["is a job's current status", "phone  screen"],
    ["stands earlier in a job's history", "Phone Screen, Offer"],
    ["stands on its own line of a history", "Saved\nPhone screen\nOffer"],
  ])("keeps the status when it %s", (_, cell) => {
    const doc = makeDoc(listed(), [
      ["Acme", "Eng", "Applied"],
      ["Globex", "Dev", cell],
    ]);
    expect(withoutAdded(doc, SCREEN)).toBe(doc);
  });
});
