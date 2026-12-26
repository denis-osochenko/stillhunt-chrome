import { describe, expect, it } from "vitest";
import { parseDetails, predefinedDetails } from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { TrackerError } from "@/errors";
import {
  addDetail,
  removeDetail,
  renameDetail,
  restoreDetail,
  setDetailValue,
} from "./details-ops";
import type { TrackerDocument } from "./table-ops";

const HEADER: Cell[] = ["Name", "Value"];

/** A document whose My details tab is `details` (absent when undefined). */
function docWith(details?: Cell[][]): TrackerDocument {
  return {
    tables: {
      main: [["Company", "Title", "Status"]],
      statuses: [],
      settings: [],
      categories: [],
      ...(details === undefined ? {} : { details }),
    },
    rules: [],
  };
}

const stored = (doc: TrackerDocument): Cell[][] | undefined =>
  doc.tables.details;

/** The stored tab with trailing blank cells trimmed, for readable comparisons. */
function shown(table: Cell[][] | undefined): string[][] {
  return (table ?? []).map((r) => {
    const out = r.map((c) => String(c ?? "").trim());
    while (out.length > 0 && out[out.length - 1] === "") out.pop();
    return out;
  });
}

async function rejects(fn: () => unknown, code: string): Promise<void> {
  let caught: unknown;
  try {
    fn();
  } catch (e) {
    caught = e;
  }
  expect(caught).toBeInstanceOf(TrackerError);
  expect((caught as TrackerError).code).toBe(code);
}

/** A hand-edited tab: extra columns, an ignored row and a repeated name. */
const EDITED: Cell[][] = [
  HEADER,
  ["Full name", "Alex", "", "keep A"],
  ["", "no name here", "keep B"],
  ["Email", "a@x.io", "keep C"],
  ["email", "dup", "keep D"],
  ["Phone", "+48 1", "", "", "keep E"],
];

describe("first write on a missing or blank tab", () => {
  it("renameDetail creates the predefined names with the rename", () => {
    const { doc, change } = renameDetail(docWith(), "GitHub", "Git Hub");
    expect(change).toEqual({ kind: "table", table: expect.any(Array) });
    const expected = predefinedDetails().map((d) =>
      d.name === "GitHub" ? { name: "Git Hub", value: "" } : d,
    );
    expect(parseDetails(stored(doc) ?? [])).toEqual(expected);
    expect(shown(stored(doc))[0]).toEqual(["Name", "Value"]);
    expect(stored(doc)).toHaveLength(1 + predefinedDetails().length);
  });

  it("setDetailValue on a blank tab keeps the predefined names", () => {
    const blank = docWith([[], ["", ""]]);
    const { doc, change } = setDetailValue(blank, "Phone", "+48 555 010");
    expect(change?.kind).toBe("table");
    expect(parseDetails(stored(doc) ?? [])).toEqual(
      predefinedDetails().map((d) =>
        d.name === "Phone" ? { ...d, value: "+48 555 010" } : d,
      ),
    );
  });

  it("addDetail on a missing tab puts the new detail after the predefined ones", () => {
    const { doc, change } = addDetail(docWith(), "Twitter", "@alex");
    expect(change?.kind).toBe("table");
    expect(parseDetails(stored(doc) ?? [])).toEqual([
      ...predefinedDetails(),
      { name: "Twitter", value: "@alex" },
    ]);
  });

  it("removeDetail drops the detail from the predefined list", () => {
    const { doc, change } = removeDetail(docWith(), "Email");
    expect(change?.kind).toBe("table");
    expect(parseDetails(stored(doc) ?? []).map((d) => d.name)).not.toContain(
      "Email",
    );
    expect(parseDetails(stored(doc) ?? [])).toHaveLength(5);
  });

  it("restoreDetail puts the detail after the named predefined one", () => {
    const { doc, change } = restoreDetail(docWith(), "Mobile", "1", "Phone");
    expect(change?.kind).toBe("table");
    expect(parseDetails(stored(doc) ?? []).map((d) => d.name)).toEqual([
      "Full name",
      "Email",
      "Phone",
      "Mobile",
      "LinkedIn",
      "GitHub",
      "Website",
    ]);
  });

  it("a no-op on a missing tab writes nothing and keeps it missing", () => {
    const { doc, change } = renameDetail(docWith(), "Email", "Email");
    expect(change).toBeNull();
    expect(stored(doc)).toBeUndefined();
  });

  it("a blank tab is treated like a missing one (whole-table write)", () => {
    const { change } = addDetail(docWith([["", null]]), "Twitter", "");
    expect(change?.kind).toBe("table");
  });
});

describe("header-only tab stays initialised", () => {
  it("addDetail appends after the header row, not as a whole table", () => {
    const { doc, change } = addDetail(docWith([HEADER]), "Website", "x");
    expect(change).toEqual({
      kind: "append",
      rowIndex: 1,
      name: "Website",
      value: "x",
    });
    expect(parseDetails(stored(doc) ?? [])).toEqual([
      { name: "Website", value: "x" },
    ]);
  });

  it("removing the last detail leaves the header only, with a delete change", () => {
    const one = docWith([HEADER, ["Website", "x"]]);
    const { doc, change } = removeDetail(one, "Website");
    expect(change).toEqual({ kind: "delete", rowIndex: 1 });
    expect(shown(stored(doc))).toEqual([["Name", "Value"]]);
    expect(parseDetails(stored(doc) ?? [])).toEqual([]);
  });

  it("removeDetail on a header-only tab is RowNotFound", async () => {
    await rejects(
      () => removeDetail(docWith([HEADER]), "Email"),
      "RowNotFound",
    );
  });
});

describe("renameDetail", () => {
  it("writes only the Name cell of the matching row", () => {
    const { doc, change } = renameDetail(docWith(EDITED), "Email", "  Mail  ");
    expect(change).toEqual({
      kind: "cell",
      rowIndex: 3,
      col: 0,
      value: "Mail",
    });
    expect(stored(doc)).toEqual([
      HEADER,
      ["Full name", "Alex", "", "keep A"],
      ["", "no name here", "keep B"],
      ["Mail", "a@x.io", "keep C"],
      ["email", "dup", "keep D"],
      ["Phone", "+48 1", "", "", "keep E"],
    ]);
  });

  it("leaves ignored rows and repeated rows exactly as they were", () => {
    const { doc } = renameDetail(docWith(EDITED), "Full name", "Name");
    expect(stored(doc)?.[2]).toEqual(["", "no name here", "keep B"]);
    expect(stored(doc)?.[4]).toEqual(["email", "dup", "keep D"]);
  });

  it("matches the name through fold, so case and spaces do not matter", () => {
    const { change } = renameDetail(docWith(EDITED), " PHONE ", "Tel");
    expect(change).toEqual({ kind: "cell", rowIndex: 5, col: 0, value: "Tel" });
  });

  it("allows a case-only change of the detail's own name", () => {
    const { change } = renameDetail(docWith(EDITED), "email", "EMAIL");
    expect(change).toEqual({
      kind: "cell",
      rowIndex: 3,
      col: 0,
      value: "EMAIL",
    });
  });

  it("returns no change when the name stays the same", () => {
    const { change } = renameDetail(docWith(EDITED), "Email", "Email");
    expect(change).toBeNull();
  });

  it("refuses a name another detail already has, ignoring case and spaces", async () => {
    const doc = docWith(EDITED);
    await rejects(
      () => renameDetail(doc, "Phone", " full   NAME "),
      "Duplicate",
    );
    expect(stored(doc)).toEqual(EDITED);
  });

  it("refuses an empty or too long name with SchemaInvalid", async () => {
    const doc = docWith(EDITED);
    await rejects(() => renameDetail(doc, "Phone", "   "), "SchemaInvalid");
    await rejects(
      () => renameDetail(doc, "Phone", "x".repeat(41)),
      "SchemaInvalid",
    );
  });

  it("accepts a name of exactly 40 characters", () => {
    const { change } = renameDetail(docWith(EDITED), "Phone", "x".repeat(40));
    expect(change).toEqual({
      kind: "cell",
      rowIndex: 5,
      col: 0,
      value: "x".repeat(40),
    });
  });

  it("is RowNotFound for a name no row holds", async () => {
    await rejects(
      () => renameDetail(docWith(EDITED), "Fax", "Telefax"),
      "RowNotFound",
    );
  });

  it("does not change the input document", () => {
    const doc = docWith(EDITED);
    renameDetail(doc, "Email", "Mail");
    expect(doc).toEqual(docWith(EDITED));
  });
});

describe("setDetailValue", () => {
  it("writes only the Value cell and keeps the text as typed", () => {
    const { doc, change } = setDetailValue(docWith(EDITED), "Phone", " =1+1 ");
    expect(change).toEqual({
      kind: "cell",
      rowIndex: 5,
      col: 1,
      value: "=1+1",
    });
    expect(stored(doc)?.[5]).toEqual(["Phone", "=1+1", "", "", "keep E"]);
  });

  it("stores a number-like value as text", () => {
    const { change } = setDetailValue(docWith(EDITED), "Phone", "0012");
    expect(change).toEqual({
      kind: "cell",
      rowIndex: 5,
      col: 1,
      value: "0012",
    });
  });

  it("writes a one-line value: line breaks become spaces", () => {
    const { change } = setDetailValue(docWith(EDITED), "Email", "a\nb");
    expect(change).toEqual({ kind: "cell", rowIndex: 3, col: 1, value: "a b" });
  });

  it("pads a short row so the value lands in column B", () => {
    const short = docWith([HEADER, ["Website"]]);
    const { doc, change } = setDetailValue(short, "Website", "https://x.io");
    expect(change).toEqual({
      kind: "cell",
      rowIndex: 1,
      col: 1,
      value: "https://x.io",
    });
    expect(stored(doc)).toEqual([HEADER, ["Website", "https://x.io"]]);
  });

  it("returns no change when the value is already stored", () => {
    const { change } = setDetailValue(docWith(EDITED), "Email", "a@x.io");
    expect(change).toBeNull();
  });

  it("refuses a value over 500 characters with SchemaInvalid", async () => {
    await rejects(
      () => setDetailValue(docWith(EDITED), "Email", "x".repeat(501)),
      "SchemaInvalid",
    );
  });

  it("is RowNotFound for a name no row holds", async () => {
    await rejects(
      () => setDetailValue(docWith(EDITED), "Fax", "1"),
      "RowNotFound",
    );
  });
});

describe("addDetail", () => {
  it("appends after the last non-blank row, leaving other rows alone", () => {
    const { doc, change } = addDetail(docWith(EDITED), "Website", "x.io");
    expect(change).toEqual({
      kind: "append",
      rowIndex: 6,
      name: "Website",
      value: "x.io",
    });
    expect(stored(doc)).toEqual([...EDITED, ["Website", "x.io"]]);
  });

  it("goes after an ignored row that is the last used row", () => {
    const tail: Cell[][] = [HEADER, ["Email", "a"], ["", "", "notes"]];
    const { change } = addDetail(docWith(tail), "Phone", "1");
    expect(change).toMatchObject({ kind: "append", rowIndex: 3 });
  });

  it("writes into the first blank row after the data, not past it", () => {
    const withBlank: Cell[][] = [HEADER, ["Email", "a"], [], [""]];
    const { change } = addDetail(docWith(withBlank), "Phone", "1");
    expect(change).toMatchObject({ kind: "append", rowIndex: 2 });
  });

  it("trims the name and the value", () => {
    const { change } = addDetail(docWith(EDITED), "  Twitter ", " @a ");
    expect(change).toMatchObject({ name: "Twitter", value: "@a" });
  });

  it("refuses a name already used, ignoring case and spaces", async () => {
    await rejects(() => addDetail(docWith(EDITED), " EMAIL ", ""), "Duplicate");
  });

  it("refuses an empty name or a too long value with SchemaInvalid", async () => {
    await rejects(() => addDetail(docWith(EDITED), "", "x"), "SchemaInvalid");
    await rejects(
      () => addDetail(docWith(EDITED), "New", "x".repeat(501)),
      "SchemaInvalid",
    );
  });
});

describe("removeDetail", () => {
  it("deletes the matching row with its extra columns", () => {
    const { doc, change } = removeDetail(docWith(EDITED), "Email");
    expect(change).toEqual({ kind: "delete", rowIndex: 3 });
    expect(stored(doc)).toEqual([
      HEADER,
      ["Full name", "Alex", "", "keep A"],
      ["", "no name here", "keep B"],
      ["email", "dup", "keep D"],
      ["Phone", "+48 1", "", "", "keep E"],
    ]);
  });

  it("is RowNotFound for a name no row holds", async () => {
    await rejects(() => removeDetail(docWith(EDITED), "Fax"), "RowNotFound");
  });

  it("does not change the input document", () => {
    const doc = docWith(EDITED);
    removeDetail(doc, "Full name");
    expect(doc).toEqual(docWith(EDITED));
  });
});

describe("restoreDetail", () => {
  it("inserts a row right after the named detail, with its value", () => {
    const { doc, change } = restoreDetail(
      docWith(EDITED),
      "GitHub",
      "gh",
      "Full name",
    );
    expect(change).toEqual({
      kind: "insert",
      rowIndex: 2,
      name: "GitHub",
      value: "gh",
    });
    expect(stored(doc)?.[2]).toEqual(["GitHub", "gh"]);
    expect(stored(doc)?.[3]).toEqual(["", "no name here", "keep B"]);
    expect(stored(doc)).toHaveLength(EDITED.length + 1);
  });

  it("puts the detail directly below the header for null", () => {
    const { change } = restoreDetail(docWith(EDITED), "First", "", null);
    expect(change).toEqual({
      kind: "insert",
      rowIndex: 1,
      name: "First",
      value: "",
    });
  });

  it("puts the detail at the end when the named one is not in the tab", () => {
    const { change } = restoreDetail(docWith(EDITED), "Last", "z", "Gone");
    expect(change).toEqual({
      kind: "insert",
      rowIndex: 6,
      name: "Last",
      value: "z",
    });
  });

  it("finds the named detail through fold", () => {
    const { change } = restoreDetail(docWith(EDITED), "X", "", " PHONE ");
    expect(change).toMatchObject({ kind: "insert", rowIndex: 6 });
  });

  it("puts back a name the tab already holds: an undo is not a typed change", () => {
    const { change } = restoreDetail(docWith(EDITED), "Phone", "", "Full name");
    expect(change).toEqual({
      kind: "insert",
      rowIndex: 2,
      name: "Phone",
      value: "",
    });
  });

  it("refuses an empty name with SchemaInvalid", async () => {
    await rejects(
      () => restoreDetail(docWith(EDITED), " ", "", null),
      "SchemaInvalid",
    );
  });

  it("undoes a removal: the row comes back in place, its extra columns do not", () => {
    const tab = EDITED.filter((_, i) => i !== 4);
    const removed = removeDetail(docWith(tab), "Email");
    const restored = restoreDetail(removed.doc, "Email", "a@x.io", "Full name");
    expect(shown(stored(restored.doc))).toEqual(
      shown([
        HEADER,
        ["Full name", "Alex", "", "keep A"],
        ["Email", "a@x.io"],
        ["", "no name here", "keep B"],
        ["Phone", "+48 1", "", "", "keep E"],
      ]),
    );
  });

  it("undoes a removal of the counted row above a repeated one: the row counts again", () => {
    // Removing Email makes the repeated "email" row the counted one; the undo puts Email above it.
    const removed = removeDetail(docWith(EDITED), "Email");
    const restored = restoreDetail(removed.doc, "Email", "a@x.io", "Full name");
    expect(shown(stored(restored.doc))).toEqual(
      shown([
        HEADER,
        ["Full name", "Alex", "", "keep A"],
        ["Email", "a@x.io"],
        ["", "no name here", "keep B"],
        ["email", "dup", "keep D"],
        ["Phone", "+48 1", "", "", "keep E"],
      ]),
    );
  });

  it("puts back a hand-entered name and value longer than the typed limits", () => {
    const longName = "n".repeat(51);
    const longValue = "v".repeat(600);
    const removed = removeDetail(
      docWith([HEADER, [longName, longValue]]),
      longName,
    );
    const restored = restoreDetail(removed.doc, longName, longValue, null);
    expect(stored(restored.doc)?.[1]).toEqual([longName, longValue]);
  });
});
