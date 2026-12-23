import { describe, expect, it } from "vitest";
import { SEED_LABELS } from "@/tracker/labels";
import { insertRow, sortDocument, type TrackerDocument } from "./table-ops";

const TODAY = "2026-03-15";

/** Unsorted tracker: Rejected (row 2), Offer (row 3), Saved (row 4); Notes holds a formula on row 3. */
function doc(extra: Partial<TrackerDocument> = {}): TrackerDocument {
  return {
    tables: {
      main: [
        ["Company", "Title", "Status", "Added on", "Updated on", "Notes"],
        ["Acme", "Eng", "Rejected", "2026-03-01", "2026-03-02", "a"],
        ["Globex", "Ops", "Offer", "2026-03-01", "2026-03-03", "=A1"],
        ["Initech", "QA", "Saved", "2026-03-01", "2026-03-04", "c"],
      ],
      statuses: [
        ["Label", "Category"],
        ...SEED_LABELS.map((l) => [l.label, l.category]),
      ],
      settings: [
        ["Key", "Value"],
        ["Status mode", "Single"],
      ],
      categories: [
        ["Category", "Color", "Meaning"],
        ["Offer", "#B6D7A8", ""],
        ["Closed", "#E8EAED", ""],
      ],
    },
    rules: [],
    ...extra,
  };
}

describe("table-ops keeps origin and formula positions with the rows", () => {
  it("does not add origin or formulas to documents that have neither", () => {
    const { doc: sorted } = sortDocument(doc());
    expect(sorted).not.toHaveProperty("origin");
    expect(sorted).not.toHaveProperty("formulas");
  });

  it("follows a formula cell to its new row when sorting", () => {
    const { doc: sorted, order } = sortDocument(
      doc({ formulas: new Set(["2:5"]), origin: [0, 1, 2, 3] }),
    );
    expect(order).not.toBeNull();
    // Offer (old row 3) is first after the sort.
    expect(sorted.tables.main[1]?.[0]).toBe("Globex");
    expect(sorted.formulas).toEqual(new Set(["1:5"]));
  });

  it("records where each row came from", () => {
    const { doc: sorted } = sortDocument(doc({ origin: [0, 1, 2, 3] }));
    // Offer, then Closed (Acme), then Initech (no category): origin of each new row.
    expect(sorted.origin).toEqual([0, 2, 1, 3]);
  });

  it("moves the shown text of typed cells with their rows when sorting", () => {
    // Globex (Offer) is row 2 and moves to row 1: its date cell's text moves with it.
    const { doc: sorted } = sortDocument(
      doc({ typed: new Map([["2:3", "2026-03-19"]]) }),
    );
    expect(sorted.typed).toEqual(new Map([["1:3", "2026-03-19"]]));
  });

  it("composes origins over repeated sorts", () => {
    const first = sortDocument(doc({ origin: [0, 1, 2, 3] })).doc;
    const next = {
      ...first,
      tables: { ...first.tables, main: [...first.tables.main] },
    };
    next.tables.main[2] = ["Zed", "Dev", "Offer", "", "", ""];
    const second = sortDocument(next).doc;
    expect(second.origin?.length).toBe(4);
    expect(new Set(second.origin)).toEqual(new Set([0, 1, 2, 3]));
  });

  it("moves formulas and origin down when a row is inserted at the top, then sorts it into place", () => {
    const inserted = insertRow(
      doc({ formulas: new Set(["2:5"]), origin: [0, 1, 2, 3] }),
      { company: "Newco", title: "Dev", status: "Saved" } as never,
      TODAY,
    );
    expect(inserted.doc.origin).toEqual([0, null, 1, 2, 3]);
    expect(inserted.doc.formulas).toEqual(new Set(["3:5"]));
    const sorted = sortDocument(inserted.doc).doc;
    expect(sorted.origin?.length).toBe(5);
    expect(sorted.origin?.filter((o) => o === null)).toHaveLength(1);
    const formulaRow = sorted.tables.main.findIndex((r) => r[0] === "Globex");
    expect(sorted.formulas).toEqual(new Set([`${formulaRow}:5`]));
  });
});
