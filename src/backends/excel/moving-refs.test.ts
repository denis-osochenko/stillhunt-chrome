/** Hand-made content beside the jobs, through sorts and adds (excel LLD §6). */
import { describe, expect, it } from "vitest";
import { FakeFile } from "@@/test/fakes/excel/fake-file";
import type { BookValue } from "@@/test/fakes/excel/make-book";
import {
  trackerBook,
  type Job,
  type TrackerOptions,
} from "@@/test/fakes/excel/tracker-book";
import { makeBook } from "@@/test/fakes/excel/make-book";
import { trackerSpec } from "@@/test/fakes/excel/tracker-book";
import { checkXlsx } from "@@/test/helpers/check-xlsx";
import { must } from "@@/test/helpers/must";
import { ExcelBackend } from "./backend";
import { Book } from "./book";
import { TrackerFile } from "./tracker-file";

const TODAY = "2026-03-15";
const THREE: Job[] = [
  ["Acme", "a", "Applied", "2026-03-04"],
  ["Globex", "g", "Applied", "2026-03-03"],
  ["Initech", "i", "Applied", "2026-03-02"],
];
const SOME = "a formula that covers only some of the jobs";

function open(bytes: Uint8Array) {
  const file = new FakeFile(bytes);
  const sleep = async () => {};
  const tracker = new TrackerFile(file, sleep);
  const backend = new ExcelBackend(async () => tracker, {
    today: () => TODAY,
    sleep,
  });
  const book = async () => {
    expect(checkXlsx(must(file.bytes))).toEqual([]);
    return Book.open(must(file.bytes));
  };
  return { file, backend, book };
}

async function add(backend: ExcelBackend, ...companies: string[]) {
  for (const company of companies)
    await backend.insertRow({ company, title: "t", status: "Saved" });
}

async function refused(bytes: Uint8Array): Promise<string> {
  const { file, backend } = open(bytes);
  const error = await backend.inspect().then(
    () => "accepted",
    (e: Error) => e.message,
  );
  expect(file.saves).toBe(0);
  return error;
}

const formulas = (book: Book, tab: number): string[] => {
  const sheet = book.wb.sheet(must(book.wb.tabs[tab]).path as string);
  return [...sheet.eachRow()].flatMap((r) =>
    r.cells.flatMap((c) => {
      const f = c.el.child("f");
      return f ? [`${r.number}:${f.text}`] : [];
    }),
  );
};

describe("totals below a blank row", () => {
  const total = (label: number, extra: BookValue[][] = []): Uint8Array => {
    const spec = trackerSpec({ jobs: THREE });
    const rows = must(must(spec.sheets[0]).rows);
    for (const [i, salary] of [100, 200, 300].entries())
      must(rows[i + 1])[6] = salary;
    const line: BookValue[] = [null, null, null, null, null, null];
    line[label] = "Total";
    rows.push([], [...line, { f: "SUM(G2:G4)", v: 600 }], ...extra);
    return makeBook(spec);
  };

  it.each<[string, number, BookValue[][]]>([
    ["beside the sum", 5, []],
    ["under Status", 3, []],
    ["under Added on", 4, []],
    [
      "under Company, with a second line",
      0,
      [["Yearly", null, null, null, null, null, { f: "G6*12", v: 7200 }]],
    ],
  ])("label %s: stays below, the sum grows", async (_, label, extra) => {
    const { backend, book } = open(total(label, extra));
    const names = async () => (await backend.load()).rows.map((r) => r.company);
    expect(await names()).toEqual(["Acme", "Globex", "Initech"]);
    await add(backend, "Umbrella", "Hooli");
    expect(await names()).toEqual([
      "Hooli",
      "Umbrella",
      "Acme",
      "Globex",
      "Initech",
    ]);
    expect(formulas(await book(), 0)).toEqual(
      extra.length ? ["8:SUM(G2:G6)", "9:G8*12"] : ["8:SUM(G2:G6)"],
    );
  });
});

describe("content in rows the jobs grow into", () => {
  const one: Job[] = [["Acme", "a", "Applied", "2026-03-04"]];

  it.each<[string, TrackerOptions]>([
    [
      SOME,
      {
        tabs: [{ name: "Stats", rows: [[{ f: "SUM(Tracker!G3:G20)", v: 0 }]] }],
      },
    ],
    [
      "cells merged across several jobs",
      { main: { after: `<mergeCells><mergeCell ref="H4:H5"/></mergeCells>` } },
    ],
    [
      "a table that covers only some of the jobs",
      { main: { after: `<autoFilter ref="J4:K9"/>` } },
    ],
    [
      "a scenario or form control tied to a job",
      {
        main: {
          after: `<scenarios><scenario name="s"><inputCells r="G9" val="1"/></scenario></scenarios>`,
        },
      },
    ],
  ])("refuses at pick: %s", async (what, o) => {
    expect(await refused(trackerBook({ jobs: one, ...o }))).toContain(what);
  });

  it("refuses a merge the first jobs would fill", async () => {
    const o = {
      main: { after: `<mergeCells><mergeCell ref="H2:H3"/></mergeCells>` },
    };
    expect(await refused(trackerBook({ jobs: [], ...o }))).toContain(
      "cells merged across several jobs",
    );
  });

  it("takes any number of adds beside what it accepts there", async () => {
    const { backend, book } = open(
      trackerBook({
        jobs: one,
        main: { after: `<mergeCells><mergeCell ref="H7:I7"/></mergeCells>` },
        tabs: [{ name: "Stats", rows: [[{ f: "SUM(Tracker!G2:G20)", v: 0 }]] }],
      }),
    );
    await add(backend, "B", "C", "D", "E", "F", "G", "H");
    expect((await backend.load()).rows).toHaveLength(8);
    expect(formulas(await book(), 4)).toEqual(["1:SUM(Tracker!G2:G20)"]);
  });
});
