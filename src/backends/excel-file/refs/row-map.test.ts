import { describe, expect, it } from "vitest";
import { MAX_ROW } from "./a1";
import { RowMap } from "./row-map";
import { partsOf, workbookParts, zipOf } from "@@/test/helpers/xlsx";
import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";
import { Workbook } from "../book/workbook";
import { checkRows, moveRows } from "./move-refs";

/** Small seeded generator so the property test is repeatable. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function shuffled(n: number, rand: () => number): number[] {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = a[i] ?? 0;
    a[i] = a[j] ?? 0;
    a[j] = tmp;
  }
  return a;
}

describe("RowMap without changes", () => {
  it("keeps every row", () => {
    const m = new RowMap(5);
    expect([1, 2, 3, 4, 5, 6, 9].map((r) => m.row(r))).toEqual([
      1, 2, 3, 4, 5, 6, 9,
    ]);
    expect(m.identity).toBe(true);
    expect(m.insertedRow).toBeNull();
    expect(m.newLast).toBe(5);
  });
});

describe("RowMap with an insert and a reorder", () => {
  // Old rows 2..5 become, in order: old 2, old 3, the new row, old 4, old 5.
  const m = new RowMap(5, true, [1, 2, 0, 3, 4]);

  it("places rows 1 to 7 as the worked example says", () => {
    expect([1, 2, 3, 4, 5, 6, 7].map((r) => m.row(r))).toEqual([
      1, 2, 3, 5, 6, 7, 8,
    ]);
  });

  it("says where the inserted row ends and how far the job rows reach", () => {
    expect(m.insertedRow).toBe(4);
    expect(m.newLast).toBe(6);
    expect(m.identity).toBe(false);
  });
});

describe("RowMap span", () => {
  const m = new RowMap(5, true, [1, 2, 0, 3, 4]);

  it("keeps a span inside row 1 as it is", () => {
    expect(m.span(1, 1)).toEqual({ from: 1, to: 1 });
  });

  it("shifts a span below the job rows by the insert", () => {
    expect(m.span(6, 9)).toEqual({ from: 7, to: 10 });
    expect(m.span(6, 6)).toEqual({ from: 7, to: 7 });
  });

  it("widens a span that covers every job row, and caps it at the grid", () => {
    expect(m.span(2, 5)).toEqual({ from: 2, to: 6 });
    expect(m.span(1, 9)).toEqual({ from: 1, to: 10 });
    expect(new RowMap(5, true).span(2, MAX_ROW)).toEqual({
      from: 2,
      to: MAX_ROW,
    });
  });

  it("returns null for a span over only some of the job rows", () => {
    expect(m.span(3, 5)).toBeNull();
    expect(m.span(2, 4)).toBeNull();
    expect(m.span(4, 7)).toBeNull();
  });

  it("reads ends written in either order", () => {
    expect(m.span(9, 6)).toEqual({ from: 7, to: 10 });
  });

  it("treats a span from row 2 as covering the job rows when there are none", () => {
    expect(new RowMap(1).span(2, 2)).toEqual({ from: 2, to: 2 });
  });
});

describe("RowMap filterSpan", () => {
  const m = new RowMap(5, true, [1, 2, 0, 3, 4]);

  it("runs from the header to the new last job row", () => {
    expect(m.filterSpan(1, 5)).toEqual({ from: 1, to: 6 });
    expect(m.filterSpan(2, 5)).toEqual({ from: 2, to: 6 });
  });

  it("is never shorter than its start", () => {
    expect(new RowMap(1).filterSpan(2, 2)).toEqual({ from: 2, to: 2 });
  });

  it("leaves a filter that starts below the header as it is", () => {
    expect(m.filterSpan(3, 5)).toEqual({ from: 3, to: 5 });
  });
});

describe("RowMap spans", () => {
  const m = new RowMap(5, true, [1, 2, 0, 3, 4]);

  it("returns the one span when there is one", () => {
    expect(m.spans(2, 5)).toEqual([{ from: 2, to: 6 }]);
  });

  it("returns the new places of a partial range as ascending runs", () => {
    // Old rows 3, 4 and 5 land on 3, 5 and 6: two runs.
    expect(m.spans(3, 5)).toEqual([
      { from: 3, to: 3 },
      { from: 5, to: 6 },
    ]);
  });

  it("shifts the rows below the job rows in the same list", () => {
    // Old rows 4 to 7 land on 5, 6, 7 and 8: one run.
    expect(m.spans(4, 7)).toEqual([{ from: 5, to: 8 }]);
    // Old rows 3 to 6 land on 3, 5, 6, 7: two runs.
    expect(m.spans(3, 6)).toEqual([
      { from: 3, to: 3 },
      { from: 5, to: 7 },
    ]);
  });
});

describe("RowMap validation", () => {
  it("rejects an order that is not a permutation", () => {
    expect(() => new RowMap(5, false, [0, 0, 2])).toThrow(RangeError);
    expect(() => new RowMap(5, false, [0, 5])).toThrow(RangeError);
  });

  it("rejects rows outside the grid", () => {
    const m = new RowMap(5);
    expect(() => m.row(0)).toThrow(RangeError);
    expect(() => m.row(MAX_ROW + 1)).toThrow(RangeError);
  });

  it("caps rows below the grid at MAX_ROW", () => {
    expect(new RowMap(MAX_ROW - 1).row(MAX_ROW)).toBe(MAX_ROW);
  });
});

describe("RowMap as a bijection", () => {
  it("maps the job rows one to one onto the new rows, skipping the inserted row", () => {
    const rand = rng(20261225);
    for (let trial = 0; trial < 50; trial++) {
      const last = 2 + Math.floor(rand() * 30);
      const inserted = rand() < 0.5;
      const m0 = new RowMap(last, inserted);
      const jobs = last - 1;
      const count = m0.newLast - 1;
      const m = new RowMap(last, inserted, shuffled(count, rand));
      const images = Array.from({ length: jobs }, (_, i) => m.row(i + 2));
      const expected = Array.from(
        { length: m.newLast - 1 },
        (_, i) => i + 2,
      ).filter((r) => r !== m.insertedRow);
      expect([...images].sort((a, b) => a - b)).toEqual(expected);
      expect(m.insertedRow === null).toBe(!inserted);
    }
  });
});

type Parts = Record<string, string>;

const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

function sheet(rows: string): string {
  return (
    DECL +
    `<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><sheetData>${rows}</sheetData></worksheet>`
  );
}

/** A header and three job rows, the way the tracker is written. */
const JOBS =
  '<row r="1"><c r="A1" t="inlineStr"><is><t>Name</t></is></c></row>' +
  '<row r="2"><c r="A2" t="inlineStr"><is><t>Ann</t></is></c></row>' +
  '<row r="3"><c r="A3" t="inlineStr"><is><t>Bob</t></is></c></row>' +
  '<row r="4"><c r="A4" t="inlineStr"><is><t>Cy</t></is></c></row>';

/** Empty row elements at the end of the grid, as some writers leave them. */
const EMPTY_TAIL = '<row r="1048575" ht="12.8"/><row r="1048576" ht="12.8"/>';

function fixture(tracker: string): Parts {
  return {
    ...workbookParts({
      sheets: [
        { title: "Tracker", rows: [] },
        { title: "Other", rows: [["x"]] },
      ],
    }),
    "xl/worksheets/sheet1.xml": sheet(tracker),
    "xl/worksheets/sheet2.xml": sheet(
      '<row r="1"><c r="A1"><v>1</v></c></row>',
    ),
  };
}

async function open(parts: Parts): Promise<Workbook> {
  return Workbook.open(await zipOf(parts));
}

async function moved(parts: Parts, map: RowMap): Promise<Parts> {
  const book = await open(parts);
  moveRows(book, map);
  return partsOf(await book.save());
}

/** The row numbers of a worksheet part, in the order they appear. */
function rowNumbers(xml: string): number[] {
  return [...xml.matchAll(/<row r="(\d+)"/g)].map((m) => Number(m[1]));
}

async function refusal(parts: Parts): Promise<string | null> {
  try {
    checkRows(await open(parts));
    return null;
  } catch (e) {
    if (e instanceof TrackerError) return e.message;
    throw e;
  }
}

const UNSUPPORTED = (what: string) =>
  `it contains ${what}, which ${PRODUCT_NAME} can't keep safely`;

describe("moveRows: rows at the end of the grid", () => {
  it("keeps row numbers ascending after an insert with empty tail rows", async () => {
    const out = await moved(fixture(JOBS + EMPTY_TAIL), new RowMap(4, true));
    const rows = rowNumbers(out["xl/worksheets/sheet1.xml"] ?? "");
    expect(rows).toEqual([...rows].sort((a, b) => a - b));
    expect(new Set(rows).size).toBe(rows.length);
    expect(rows.at(-1)).toBe(1048576);
  });

  it("drops the empty row that an insert pushes past the grid", async () => {
    const out = await moved(fixture(JOBS + EMPTY_TAIL), new RowMap(4, true));
    expect(rowNumbers(out["xl/worksheets/sheet1.xml"] ?? "")).toEqual([
      1, 3, 4, 5, 1048576,
    ]);
  });

  it("keeps row numbers ascending through a second insert", async () => {
    const once = await moved(fixture(JOBS + EMPTY_TAIL), new RowMap(4, true));
    const twice = await moved(once, new RowMap(5, true));
    const rows = rowNumbers(twice["xl/worksheets/sheet1.xml"] ?? "");
    expect(rows).toEqual([...rows].sort((a, b) => a - b));
    expect(new Set(rows).size).toBe(rows.length);
  });

  it("refuses a value in the last row of the grid, before any change", async () => {
    const last =
      '<row r="1048576"><c r="A1048576" t="inlineStr"><is><t>x</t></is></c></row>';
    expect(await refusal(fixture(JOBS + last))).toBe(
      UNSUPPORTED("text in the last row of the sheet"),
    );
  });

  it("refuses a formula in the last row of the grid", async () => {
    const last = '<row r="1048576"><c r="B1048576"><f>1+1</f></c></row>';
    expect(await refusal(fixture(JOBS + last))).toBe(
      UNSUPPORTED("text in the last row of the sheet"),
    );
  });

  it("accepts empty tail rows", async () => {
    expect(await refusal(fixture(JOBS + EMPTY_TAIL))).toBeNull();
  });
});
