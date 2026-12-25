// The user's own Excel table around the jobs, when it goes on below the last one (Excel PRD §3, §5).
import { describe, expect, it } from "vitest";
import { Workbook } from "@/backends/xlsx/workbook";
import { categoriesTable, SEED_CATEGORIES } from "@/tracker/categories";
import { SEED_LABELS } from "@/tracker/labels";
import type { Cell } from "@/tracker/parse";
import { settingsTable, statusesTable } from "@/tracker/tabs";
import { backendFor, trackerBytes } from "@@/test/helpers/excel-tracker";

const HEADER = ["Company", "Title", "Status", "Notes", "Extra"];
const JOBS: Cell[][] = [
  ["Acme", "Engineer", "Applied", "n1"],
  ["Globex", "Designer", "Saved", "n2"],
];
const TABLE = "/xl/tables/table1.xml";

/** Adds three jobs to a tracker whose rows lie in an Excel table over `ref`, with a read after each. */
async function addThree(rows: Cell[][], ref: string) {
  const { backend, handle } = backendFor(
    trackerBytes({
      tables: {
        main: [HEADER, ...rows],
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
          `<table id="1" name="Jobs" displayName="Jobs" ref="${ref}"><autoFilter ref="${ref}"/></table>`,
          "application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml",
        ],
      },
    }),
    { today: () => "2025-12-25" },
  );
  for (const company of ["One", "Two", "Three"]) {
    await backend.insertRow({ company, title: "x", status: "Saved" });
    await backend.load(); // throws when a save locked the file
  }
  const book = await Workbook.open(handle.bytes);
  const [tab] = book.tabs();
  if (!tab) throw new Error("no tab");
  const xml = book.pkg.text(TABLE) ?? "";
  return {
    areas: [...xml.matchAll(/ref="([^"]+)"/g)].map((m) => m[1]),
    formulas: book.sheet(tab).formulas(),
  };
}

describe("backend with a table that goes on below the jobs", () => {
  it("keeps rows prepared with a calculated column in the table", async () => {
    const f = "LEN(Jobs[[#This Row],[Company]])";
    const blank = [null, null, null, null, `=${f}`];
    const { areas, formulas } = await addThree(
      [...JOBS.map((j) => [...j, `=${f}`]), blank, blank, blank],
      "A1:E6",
    );
    expect(areas).toEqual(["A1:E9", "A1:E9"]);
    expect(formulas.at(-1)).toMatchObject({ row: 9, text: f });
  });

  it("keeps a total the user made in the table's last row", async () => {
    const { areas, formulas } = await addThree(
      [...JOBS, ["Total", null, null, null, "=COUNTA(D2:D3)"]],
      "A1:E4",
    );
    expect(areas).toEqual(["A1:E7", "A1:E7"]);
    expect(formulas).toHaveLength(1);
    expect(formulas[0]).toMatchObject({ row: 7, text: "COUNTA(D2:D6)" });
  });

  it("does not stretch the table while jobs take its blank rows", async () => {
    const { areas } = await addThree(JOBS, "A1:E7");
    expect(areas).toEqual(["A1:E7", "A1:E7"]);
  });
});
