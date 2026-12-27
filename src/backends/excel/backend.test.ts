import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFile, fakeHandles } from "@@/test/fakes/excel/file";
import { workbookBytes, type RichCell } from "@@/test/fakes/excel/workbook";
import type { Cell } from "@/tracker/parse";
import { rowKey } from "@/tracker/keys";
import type { RowRef } from "@/tracker/types";
import { ExcelBackend } from "./backend";
import { TrackerFile } from "./file";
import { newWorkbook } from "./new-workbook";
import { Workbook } from "./workbook";
import { Package } from "./xlsx/package";

const TODAY = "2026-12-22";
const NEW = { title: "Dev", status: "Saved" };
const ref = (company: string, rowNumber = 2): RowRef => ({
  key: rowKey(company, "Dev"),
  rowNumber,
});

const backendOf = (file: FakeFile, readOnly = false): ExcelBackend =>
  new ExcelBackend(new TrackerFile(fakeHandles({ a: file }), "a"), {
    today: () => TODAY,
    readOnly,
  });
/** A new tracker with the jobs Acme and Globex. */
async function setup() {
  const file = new FakeFile(await newWorkbook("single"));
  const backend = backendOf(file);
  await backend.insertRow({ ...NEW, company: "Acme" });
  await backend.insertRow({ ...NEW, company: "Globex" });
  file.writes = 0;
  return { file, backend };
}
/** What another program saves: the same file with one more job. */
async function elsewhere(file: FakeFile, company: string): Promise<Uint8Array> {
  const copy = new FakeFile(file.bytes);
  await backendOf(copy).insertRow({ ...NEW, company });
  return copy.bytes;
}
const companies = async (file: FakeFile): Promise<unknown[]> =>
  (await Workbook.open(file.bytes)).doc.tables.main.slice(1).map((r) => r[0]);
const code = (p: Promise<unknown>): Promise<unknown> =>
  p.then(
    () => null,
    (e: { code?: string }) => e.code,
  );

describe("ExcelBackend", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("does not write a file with nothing out of place", async () => {
    const { file, backend } = await setup();
    const { rows, stamp } = await backend.load();
    expect(rows.map((r) => r.company)).toEqual(["Globex", "Acme"]);
    expect(stamp).toBe(`${file.modified}:${file.bytes.length}`);
    await backend.load();
    expect(file.writes).toBe(0);
  });

  it("a dropdown on one job keeps its choices through a read that sorts and an added job", async () => {
    const day = (n: number) => `2026-12-0${n}`;
    const file = new FakeFile(
      await workbookBytes({
        sheets: [
          {
            title: "Tracker",
            rows: [
              ["Company", "Title", "Status", "Updated on"],
              ...["A", "B", "C", "D", "E"].map((c, i) => [
                c,
                "Dev",
                "Saved",
                day(i + 1),
              ]),
            ],
            after:
              '<dataValidations count="1"><dataValidation type="list" sqref="G6"><formula1>Lists!A1:A3</formula1></dataValidation></dataValidations>',
          },
          { title: "Lists", rows: [["x"], ["y"], ["z"]] },
        ],
      }),
    );
    const backend = backendOf(file);
    const rule = async () => {
      const pkg = await Package.open(file.bytes);
      const el = [...pkg.root("xl/worksheets/sheet1.xml").deep()].find(
        (e) => e.first("formula1")?.text.startsWith("Lists") ?? false,
      );
      return [el?.attr("sqref"), el?.first("formula1")?.text];
    };
    const { rows } = await backend.load();
    expect(rows[0]?.company).toBe("E"); // it was in row 6
    expect(await rule()).toEqual(["G2", "Lists!A1:A3"]);
    await backend.insertRow({ ...NEW, company: "New" });
    expect(await rule()).toEqual(["G3", "Lists!A1:A3"]);
  });

  it("tidies a file on reading it, in one write, and gives the stamp of the result", async () => {
    const file = new FakeFile(
      await workbookBytes({
        sheets: [
          {
            title: "Jobs",
            rows: [
              ["Company", "Title", "Status"],
              ["Acme", "Dev", "Applied"],
              ["Globex", "Dev", "Saved"],
            ],
          },
        ],
      }),
    );
    const { rows, stamp } = await backendOf(file).load();
    expect(rows.map((r) => r.company)).toEqual(["Globex", "Acme"]);
    expect(file.writes).toBe(1);
    expect(stamp).toBe(`${file.modified}:${file.bytes.length}`);
    await backendOf(file).load();
    expect(file.writes).toBe(1);
  });

  it("reads without writing when it may not write", async () => {
    const file = new FakeFile(
      await workbookBytes({
        sheets: [
          {
            title: "Jobs",
            rows: [
              ["Company", "Title"],
              ["a", "b"],
            ],
          },
        ],
      }),
    );
    expect((await backendOf(file, true).load()).rows).toHaveLength(1);
    expect(file.writes).toBe(0);
  });

  it("applies a change to what another program saved since the last read", async () => {
    const { file, backend } = await setup();
    file.change(await elsewhere(file, "Initech"));
    await backend.setStatus(ref("Acme"), "Applied", ["Saved"]);
    expect(await companies(file)).toEqual(["Initech", "Globex", "Acme"]);
  });

  it("makes the change again when the file is saved elsewhere at that moment", async () => {
    const { file, backend } = await setup();
    const theirs = await elsewhere(file, "Initech");
    file.beforeSwap = () => {
      file.beforeSwap = undefined;
      file.change(theirs);
    };
    await backend.insertRow({ ...NEW, company: "Umbrella" });
    expect(await companies(file)).toEqual([
      "Umbrella",
      "Initech",
      "Globex",
      "Acme",
    ]);
    expect(file.writes).toBe(1);
  });

  it("gives up after three such moments and leaves the file to the other program", async () => {
    const { file, backend } = await setup();
    let n = 0;
    file.beforeSwap = () => {
      n++;
      file.modified++;
    };
    const before = file.bytes;
    expect(await code(backend.insertRow({ ...NEW, company: "Umbrella" }))).toBe(
      "FileBusy",
    );
    expect(n).toBe(3);
    expect(file.bytes).toBe(before);
  });

  it("starts from the file again after a save that failed", async () => {
    const { file, backend } = await setup();
    const before = file.bytes;
    file.failures.set(
      "close",
      new DOMException("x", "NoModificationAllowedError"),
    );
    expect(await code(backend.insertRow({ ...NEW, company: "Umbrella" }))).toBe(
      "FileBusy",
    );
    expect(file.bytes).toBe(before);
    expect((await backend.load()).rows.map((r) => r.company)).toEqual([
      "Globex",
      "Acme",
    ]);
    // The retry is no duplicate: the first try never reached the file.
    await backend.insertRow({ ...NEW, company: "Umbrella" });
    expect(await companies(file)).toHaveLength(3);
  });

  it("needs Chrome's permission for every read and change", async () => {
    const { file, backend } = await setup();
    file.permission = "prompt";
    expect(await code(backend.load())).toBe("FileAccess");
    expect(await code(backend.setSetting("staleDays", "7"))).toBe("FileAccess");
    file.permission = "granted";
    expect(await code(backend.load())).toBeNull();
  });

  const HEADER = ["Company", "Title", "Status", "Updated on", "Score"];
  const withRow = async (...row: (Cell | RichCell)[]): Promise<FakeFile> =>
    new FakeFile(
      await workbookBytes({
        sheets: [{ title: "Tracker", rows: [HEADER, row] }],
      }),
    );

  it("never writes over a formula in Status, and leaves one in Updated on to itself", async () => {
    const formula = { v: "Saved", f: 'IF(1,"Saved")' };
    const status = await withRow("Acme", "Dev", formula, 46000);
    expect(
      await code(backendOf(status).setStatus(ref("Acme"), "Offer", ["Saved"])),
    ).toBe("FormulaCell");
    expect(status.writes).toBe(0);

    const date = await withRow("Acme", "Dev", "Saved", {
      v: 46000,
      f: "NOW()",
    });
    const { transition } = await backendOf(date).setStatus(
      ref("Acme"),
      "Offer",
      ["Saved"],
    );
    const undone = await backendOf(date).undoStatus(
      ref("Acme"),
      transition.undo,
      "2026-01-01",
      ["Offer"],
    );
    expect(undone).toEqual(ref("Acme"));
    const { doc } = await Workbook.open(date.bytes);
    expect(doc.tables.main[1]?.[2]).toBe("Saved");
    expect([...(doc.formulas ?? [])]).toEqual(["1:3"]);
  });

  it("speaks of the file when a cell cannot be edited", async () => {
    const file = await withRow("Acme", "Dev", { v: "x", f: "A2" }, 46000, 5);
    await expect(
      backendOf(file).updateCells(ref("Acme"), { Score: "6" }, {}),
    ).rejects.toMatchObject({
      message: "This cell holds a number or a date in the file. Edit it there.",
    });
    const own = await withRow("Acme", "Dev", "", 46000, { v: "x", f: "A2" });
    await expect(
      backendOf(own).updateCells(ref("Acme"), { Score: "6" }, {}),
    ).rejects.toMatchObject({
      message: "This cell holds a formula in the file.",
    });
  });

  it("takes the Status dropdown away in history mode and brings it back", async () => {
    const { file, backend } = await setup();
    const sheet = async () => {
      const pkg = await (
        await import("./xlsx/package")
      ).Package.open(file.bytes);
      return pkg.text("xl/worksheets/sheet1.xml") ?? "";
    };
    await backend.setStatusMode("history");
    expect(await sheet()).not.toContain("dataValidation");
    await backend.setStatusMode("single");
    expect(await sheet()).toContain("Statuses!$A$2:$A$1000");
  });
});
