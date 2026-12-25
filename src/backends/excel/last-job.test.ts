// Which rows are jobs and which are the user's own lines below them (Excel HLD §7).
import { describe, expect, it } from "vitest";
import { Workbook } from "@/backends/xlsx/workbook";
import { categoriesTable, SEED_CATEGORIES } from "@/tracker/categories";
import { SEED_LABELS } from "@/tracker/labels";
import type { Cell } from "@/tracker/parse";
import { settingsTable, statusesTable } from "@/tracker/tabs";
import { backendFor, trackerBytes } from "@@/test/helpers/excel-tracker";

const HEADER = ["Company", "Title", "Status", "Added on", "Updated on", "Pay"];
const JOBS: Cell[][] = [
  ["Acme", "Engineer", "Saved", 45990, 45990, 10],
  ["Globex", "Designer", "Applied", 45991, 45992, 20],
  ["Initech", "Analyst", "Saved", 45993, 45994, 30],
];
const TABLE = "/xl/tables/table1.xml";

/** The jobs in a table named Table1 over A1:F4, and `below` from row 5 on. */
async function open(below: Cell[][], names?: string) {
  const { backend, handle } = backendFor(
    trackerBytes({
      tables: {
        main: [HEADER, ...JOBS, ...below],
        statuses: statusesTable(SEED_LABELS),
        categories: categoriesTable(SEED_CATEGORIES),
        settings: settingsTable({ statusMode: "single" }),
      },
      main: {
        after: '<tableParts count="1"><tablePart r:id="rId1"/></tableParts>',
        rels: [["table", TABLE]],
      },
      parts: {
        [TABLE.slice(1)]: [
          '<table id="1" name="Table1" displayName="Table1" ref="A1:F4"><autoFilter ref="A1:F4"/></table>',
          "application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml",
        ],
      },
      ...(names ? { names } : {}),
    }),
    { today: () => "2025-12-25" },
  );
  const companies = async () =>
    (await backend.load()).rows.map((r) => r.company).sort();
  const file = async () => {
    const book = await Workbook.open(handle.bytes);
    const [tab] = book.tabs();
    if (!tab) throw new Error("no tab");
    return {
      table: /<table [^>]*ref="([^"]+)"/.exec(book.pkg.text(TABLE) ?? "")?.[1],
      formulas: book
        .sheet(tab)
        .formulas()
        .map((f) => `${f.row}: ${f.text}`),
    };
  };
  return { backend, companies, file };
}
const SEEN = ["Acme", "Globex", "Initech"];
const NONE = [null, null, null, null, null];

describe("last-job: total lines", () => {
  it.each([
    ["a table column", "SUM(Table1[Pay])"],
    ["a table column, on data only", "SUM(Table1[[#Data],[Pay]])"],
    ["a table named in other letters", "SUBTOTAL(109,TABLE1[Pay])"],
  ])("a total over %s stays under the jobs and the table", async (_, f) => {
    const { backend, companies, file } = await open([
      [],
      ["Total", null, null, null, null, `=${f}`],
    ]);
    expect(await companies()).toEqual(SEEN);
    expect(await file()).toEqual({ table: "A1:F4", formulas: [`6: ${f}`] });
    for (const company of ["One", "Two"]) {
      await backend.insertRow({ company, title: "x", status: "Saved" });
      await backend.load();
    }
    expect(await file()).toEqual({ table: "A1:F6", formulas: [`7: ${f}`] });
  });

  it("a total over a named range stays under the jobs", async () => {
    const { backend, companies, file } = await open(
      [["Total", null, null, null, null, "=SUM(pay)"]],
      '<definedName name="Pay">Tracker!$F$2:$F$4</definedName>',
    );
    expect(await companies()).toEqual(SEEN);
    await backend.insertRow({ company: "One", title: "x", status: "Saved" });
    await backend.load();
    expect(await file()).toEqual({
      table: "A1:F5",
      formulas: ["6: SUM(pay)"],
    });
  });

  it.each([
    ["Company", 0],
    ["Title", 1],
    ["Status", 2],
    ["Added on", 3],
    ["Updated on", 4],
  ])("the label of a total can stand in %s", async (_, col) => {
    const label: Cell[] = [...NONE, "=SUM(F2:F4)"];
    label[col] = "Total";
    const { backend, companies, file } = await open([[], label]);
    expect(await companies()).toEqual(SEEN);
    await backend.insertRow({ company: "One", title: "x", status: "Saved" });
    await backend.insertRow({ company: "Two", title: "x", status: "Saved" });
    expect(await companies()).toEqual([...SEEN, "One", "Two"]);
    expect((await file()).formulas).toEqual(["8: SUM(F2:F6)"]);
  });

  it("lines worked out from a total stay below it", async () => {
    const line = (name: string, f: string): Cell[] => [
      name,
      null,
      null,
      null,
      null,
      f,
    ];
    const { backend, companies, file } = await open([
      [],
      line("Total", "=SUM(F2:F4)"),
      line("Average", "=F6/COUNTA(A2:A4)"),
      line("Yearly", "=F6*12"),
      line("Yearly, net", "=F8*0.8"),
    ]);
    expect(await companies()).toEqual(SEEN);
    await backend.insertRow({ company: "One", title: "x", status: "Saved" });
    await backend.insertRow({ company: "Two", title: "x", status: "Saved" });
    expect(await companies()).toEqual([...SEEN, "One", "Two"]);
    expect((await file()).formulas).toEqual([
      "8: SUM(F2:F6)",
      "9: F8/COUNTA(A2:A6)",
      "10: F8*12",
      "11: F10*0.8",
    ]);
  });
});

describe("last-job: rows that are still jobs", () => {
  it.each<[string, Cell[]]>([
    ["with both names", ["Hooli", "Dev", null, null, null, "=SUM(A2:A5)"]],
    ["with a status", ["Hooli", null, "Saved", null, null, "=SUM(A2:A5)"]],
    ["with a date", ["Hooli", null, null, null, 45995, "=SUM(A2:A5)"]],
    [
      "that doubles another job's pay",
      ["Hooli", null, null, null, null, "=F4*2"],
    ],
    [
      "that reads a heading",
      ["Hooli", null, null, null, null, "=Table1[[#Headers],[Pay]]"],
    ],
  ])("a row %s", async (_, row) => {
    const { companies } = await open([row]);
    expect(await companies()).toEqual(["Acme", "Globex", "Hooli", "Initech"]);
  });

  it("a row of the table with its share of the table's column", async () => {
    const { backend } = backendFor(
      trackerBytes({
        tables: {
          main: [
            [...HEADER, "Share"],
            ...JOBS.map((j) => [...j, "=F2/SUM(Table1[Pay])"]),
            ["Hooli", null, null, null, null, 5, "=F5/SUM(Table1[Pay])"],
          ],
        },
        main: { rels: [["table", TABLE]] },
        parts: {
          [TABLE.slice(1)]: [
            '<table id="1" name="Table1" displayName="Table1" ref="A1:G5"/>',
            "application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml",
          ],
        },
      }),
    );
    expect((await backend.load()).rows).toHaveLength(4);
  });
});
