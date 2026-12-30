import { describe, expect, it } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { SEED_LABELS } from "@/tracker/labels";
import { statusesTable } from "@/tracker/tabs";
import { excelBackend, readTables } from "@@/test/helpers/excel-backend";
import { FakeFile } from "@@/test/helpers/file-handle";
import {
  makeXlsx,
  type TabSpec,
  type WorkbookSpec,
} from "@@/test/helpers/xlsx";
import { excelFileProvider } from "./provider";

// A file is refused when it is opened or never: no job added later may turn it into one that is.
const HEADER = ["Company", "Title", "Status", "Updated on", "Score"];
const LABELS: TabSpec = { name: "Statuses", rows: statusesTable(SEED_LABELS) };
const job = (n: number) => [`Co ${n}`, "Dev", "Applied", 46000 + n, n];

interface Content {
  jobs?: number;
  /** Rows under the jobs. */
  below?: TabSpec["rows"];
  tab?: Partial<TabSpec>;
  /** A formula on another tab. */
  formula?: string;
  book?: Partial<WorkbookSpec>;
}

async function tracker({ jobs = 0, below = [], ...rest }: Content) {
  const main: TabSpec = {
    name: "Tracker",
    rows: [HEADER, ...Array.from({ length: jobs }, (_, i) => job(i)), ...below],
    ...rest.tab,
  };
  const stats: TabSpec = { name: "Stats", rows: [[rest.formula ?? "x"]] };
  const file = new FakeFile(
    "t.xlsx",
    await makeXlsx({ tabs: [main, LABELS, stats], ...rest.book }),
  );
  return { file, backend: excelBackend(file, { today: () => "2026-12-20" }) };
}

const table = (xml: string): Content => ({
  tab: { rels: [{ id: "r1", kind: "table", target: "../t.xml" }] },
  book: { parts: { "xl/t.xml": { xml } } },
});
const SOME = "a formula that uses only some of the job rows";
const MERGED = "cells merged across several job rows";
const merge = (ref: string) => ({
  after: `<mergeCells><mergeCell ref="${ref}"/></mergeCells>`,
});

describe("content that a later job would run into is refused on opening", () => {
  it.each<[string, string, Content]>([
    [
      "a table with a total row and no jobs",
      "a table with a total row",
      table('<table ref="A1:E3" totalsRowCount="1"/>'),
    ],
    [
      "a table that starts under the jobs",
      "a table that holds only some of the job rows",
      { jobs: 1, ...table('<table ref="A4:E6"/>') },
    ],
    [
      "a range that starts under the last job",
      SOME,
      { jobs: 1, formula: "=SUM(Tracker!E3:E20)|0" },
    ],
    [
      "a range far below the jobs",
      SOME,
      { jobs: 1, formula: "=SUM(Tracker!E300:E400)|0" },
    ],
    [
      "a range that starts under the header of an empty tracker",
      SOME,
      { formula: "=SUM(Tracker!E3:E20)|0" },
    ],
    [
      "a range over rows with formulas filled down in advance",
      SOME,
      {
        jobs: 1,
        below: [["", "", "", "", "", "=E3*2|0"]],
        formula: "=SUM(Tracker!E3:E20)|0",
      },
    ],
    [
      "a range of several tabs that the jobs outgrow",
      SOME,
      { jobs: 1, formula: "=SUM(Tracker:Statuses!E2:E4)|0" },
    ],
    [
      "a named range under the jobs",
      "a named range that covers only some of the job rows",
      {
        jobs: 1,
        book: {
          workbook:
            '<definedNames><definedName name="Next">Tracker!$A$3:$A$9</definedName></definedNames>',
        },
      },
    ],
    [
      "a named range that moves, in an empty tracker",
      "a named range that moves with the cell using it",
      {
        book: {
          workbook:
            '<definedNames><definedName name="Here">Tracker!$A2</definedName></definedNames>',
        },
      },
    ],
    ["merged cells under the jobs", MERGED, { jobs: 1, tab: merge("H4:H5") }],
    ["merged cells under the header", MERGED, { tab: merge("H1:H2") }],
  ])("%s", async (_, what, content) => {
    const { file, backend } = await tracker(content);
    const before = file.bytes;
    await expect(backend.load()).rejects.toMatchObject({
      code: "FileProblem",
      message: `it contains ${what}, which ${PRODUCT_NAME} can't keep safely`,
    });
    const picked = excelFileProvider(async () => file).inspect("id");
    await expect(picked).rejects.toMatchObject({ code: "FileRefused" });
    expect(file.bytes).toBe(before);
  });
});

/** Adds jobs one by one; the file must read cleanly after each. */
async function grow({ file, backend }: Awaited<ReturnType<typeof tracker>>) {
  const had = (await backend.load()).rows.length;
  for (let n = 1; n <= 6; n++) {
    await backend.insertRow({ company: `New ${n}`, title: "Dev" });
    expect((await backend.load()).rows).toHaveLength(had + n);
  }
  return readTables(file.bytes);
}

describe("content that a later job never runs into is not refused", () => {
  const NOTES = [["", "", "", "", "Goals"], ["", "", "", "", 1], [], [], []];
  it.each<[string, Content]>([
    [
      "a range below a filled row, which moves down with it",
      { jobs: 1, below: NOTES, formula: "=SUM(Tracker!E4:E7)|1" },
    ],
    [
      "merged cells below a filled row",
      { jobs: 1, below: [[], ...NOTES], tab: merge("G5:G7") },
    ],
    [
      "a list over all jobs, shorter than they get",
      { jobs: 1, formula: "=SUM(Tracker!E2:E4)|1" },
    ],
    [
      "a list with its header in an empty tracker",
      { formula: "=SUM(Tracker!E1:E3)|0" },
    ],
    ["a table without jobs", table('<table ref="A1:E2"/>')],
    [
      "whole columns of several tabs",
      { jobs: 1, formula: "=COUNTA(Tracker:Statuses!A:A)|2" },
    ],
    [
      "the header cell of several tabs",
      { jobs: 1, formula: "=COUNTA(Tracker:Statuses!A1)|2" },
    ],
  ])("%s", async (_, content) => {
    await grow(await tracker(content));
  });

  it("the total of a block under the jobs keeps counting that block", async () => {
    const t = await tracker({
      jobs: 1,
      below: [...NOTES, ["", "", "", "", "=SUM(E4:E7)|1"]],
    });
    const { main } = await grow(t);
    expect(main.map((r) => r[4]).filter((v) => v === "Goals")).toHaveLength(1);
  });
});

describe("whatever is there: a file that opens takes any number of jobs", () => {
  it.each([1, 2, 3, 4, 5, 6])("seed %i", async (seed) => {
    let s = seed;
    const roll = (n: number): number => {
      s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
      return Math.floor((s / 0x80000000) * n);
    };
    let opened = 0;
    for (let n = 0; n < 20; n++) {
      const from = 1 + roll(9);
      const to = from + roll(5);
      const range = `E${from}:E${to}`;
      const tabs = roll(6) === 0 ? "Tracker:Statuses" : "Tracker";
      const jobs = roll(4);
      const t = await tracker({
        jobs,
        below: Array.from({ length: roll(6) }, () =>
          roll(3) === 0 ? ["", "", "", "", 5] : [],
        ),
        formula: `=SUM(${tabs}!${range})|1`,
        ...(roll(3) === 0 ? { tab: merge(`H${from}:H${to}`) } : {}),
      });
      const opens = await t.backend.load().then(
        () => true,
        () => false,
      );
      if (!opens) continue;
      opened++;
      await grow(t);
    }
    expect(opened).toBeGreaterThan(0);
  });
});
