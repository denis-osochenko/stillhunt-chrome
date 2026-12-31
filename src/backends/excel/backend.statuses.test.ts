/** A new status in the job's own save (any-status HLD §3). */
import { afterEach, describe, expect, it, vi } from "vitest";
import { CheckedFile } from "@@/test/fakes/excel/checked-file";
import { FIRST_OWN_STYLE } from "@@/test/fakes/excel/make-book";
import {
  JOBS,
  trackerBook,
  type TrackerOptions,
} from "@@/test/fakes/excel/tracker-book";
import { checkXlsx } from "@@/test/helpers/check-xlsx";
import { must } from "@@/test/helpers/must";
import { rowKey } from "@/tracker/keys";
import { SEED_LABELS } from "@/tracker/labels";
import { statusesTable } from "@/tracker/tabs";
import { ExcelBackend } from "./backend";
import { Book } from "./book";
import { encodeEscapes } from "./ooxml/strings";
import { TrackerFile } from "./tracker-file";

const NEW = "Phone screen";
const ADDED = { label: NEW, category: "Closed" };
const SEEDED = statusesTable(SEED_LABELS);

function open(options: TrackerOptions = {}) {
  const file = new CheckedFile(trackerBook(options));
  const sleep = async () => undefined;
  const tracker = new TrackerFile(file, sleep);
  const backend = new ExcelBackend(async () => tracker, {
    today: () => "2026-03-15",
    sleep,
  });
  return { file, backend };
}
const bookIn = (file: CheckedFile) => Book.open(must(file.bytes));
const statusRows = async (file: CheckedFile) =>
  (await bookIn(file)).doc.tables.statuses.map((r) => r.slice(0, 2));
const initech = { key: rowKey("Initech", "Analyst"), rowNumber: 5 };

const move = (b: ExcelBackend, label = NEW, newUnder?: string) =>
  b.setStatus(initech, label, ["Tech interview"], newUnder);

afterEach(() => vi.restoreAllMocks());

describe("ExcelBackend with a new status", () => {
  it("saves once for a move, its Undo and a new job", async () => {
    const { file, backend } = open();
    await backend.load();
    const start = file.saves;

    const res = await move(backend, NEW, "Closed");
    expect(file.saves).toBe(start + 1);
    expect(await statusRows(file)).toEqual([...SEEDED, [NEW, "Closed"]]);

    await backend.undoStatus(
      res.ref,
      res.transition.undo,
      "2026-03-05",
      res.transition.newCell.split(", "),
      res.added,
    );
    expect(file.saves).toBe(start + 2);
    expect(await statusRows(file)).toEqual(SEEDED);

    await backend.insertRow(
      { company: "A", title: "b", status: NEW },
      "Closed",
    );
    expect(file.saves).toBe(start + 3);
    expect(await statusRows(file)).toEqual([...SEEDED, [NEW, "Closed"]]);
  });

  it.each<[string, string[]]>([
    ["another status", ["Call", "Closed"]],
    ["the same status", [NEW, "Closed"]],
  ])(
    "reads the file again when another program added %s, and adds it once",
    async (_, row) => {
      const { file, backend } = open();
      file.beforeClose = () =>
        file.change(
          trackerBook({ statuses: { rows: [...SEEDED, row] }, jobs: JOBS }),
        );
      const res = await move(backend, NEW, "Closed");
      expect(file.aborts).toBe(1);
      expect(file.saves).toBe(1);
      const own = row[0] === NEW ? [] : [[NEW, "Closed"]];
      expect(res.added).toEqual(own.length > 0 ? ADDED : undefined);
      expect(await statusRows(file)).toEqual([...SEEDED, row, ...own]);
    },
  );

  it("covers the new status with the colour rule of its category", async () => {
    const { file, backend } = open();
    await move(backend, NEW, "Closed");
    const frame = (await bookIn(file)).mainSheet.frame;
    const formulas = [...frame.descendants()]
      .filter((e) => e.name === "formula")
      .map((e) => e.text);
    // The list of Closed starts with "Rejected" and now ends with the new label.
    expect(formulas).toContainEqual(
      expect.stringMatching(
        /",rejected,withdrawn,[^"]*,position closed,phone screen,"/,
      ),
    );
  });

  it("keeps a file valid whose list has a status with a character XML cannot hold", async () => {
    const odd = "Phone\u0002 call";
    const { file, backend } = open({
      statuses: { rows: [...SEEDED, [encodeEscapes(odd), "Closed"]] },
    });
    await move(backend, odd);
    expect(checkXlsx(must(file.bytes))).toEqual([]);
    expect((await statusRows(file)).at(-1)).toEqual([odd, "Closed"]);
    expect((await backend.load()).rows.map((r) => r.status.at(-1))).toContain(
      odd,
    );
  });

  it("makes a missing Statuses tab, with the seed list and the new status", async () => {
    const { file, backend } = open({ without: ["Statuses"] });
    await move(backend, NEW, "Closed");
    expect(await statusRows(file)).toEqual([...SEEDED, [NEW, "Closed"]]);
    expect(file.saves).toBe(1);
  });

  it("keeps the formats and a third column of Statuses", async () => {
    const rows = statusesTable(SEED_LABELS).map((r, i) => [
      i === 1 ? { v: r[0] as string, s: FIRST_OWN_STYLE } : (r[0] as string),
      r[1] as string,
      i === 1 ? "ask Ann" : null,
    ]);
    const { file, backend } = open({ statuses: { rows } });
    const look = async () => {
      const book = await bookIn(file);
      const sheet = book.wb.sheet(must(book.sides.statuses).path);
      return [sheet.styleAt(2, 1), book.doc.tables.statuses[1]?.[2]];
    };
    const before = await look();
    expect(before[0]).toBeGreaterThan(0);

    const res = await move(backend, NEW, "Closed");
    expect(await statusRows(file)).toEqual([...SEEDED, [NEW, "Closed"]]);
    expect(await look()).toEqual(before);
    await backend.undoStatus(
      res.ref,
      res.transition.undo,
      "2026-03-05",
      res.transition.newCell.split(", "),
      res.added,
    );
    expect(await look()).toEqual(before);
    expect(await statusRows(file)).toEqual(SEEDED);
  });

  it.each(["=1+1", "007", "2026-01-05", "TRUE"])(
    "stores the name %s as text in both tabs",
    async (name) => {
      const { file, backend } = open();
      const res = await move(backend, name, "Closed");
      const book = await bookIn(file);
      const statuses = book.wb.sheet(must(book.sides.statuses).path);
      for (const cell of [
        statuses.cell(SEEDED.length + 1, 1),
        book.mainSheet.cell(res.ref.rowNumber, 4),
      ]) {
        expect(cell?.attr("t")).toBe("inlineStr");
        expect(cell?.child("f")).toBeUndefined();
      }
    },
  );

  it.each<[string, (b: ExcelBackend) => Promise<unknown>]>([
    ["a move", (b) => move(b, "Offer")],
    ["a move to a listed status", (b) => move(b, "Offer", "Closed")],
    ["a new job", (b) => b.insertRow({ company: "A", title: "b" })],
    [
      "a new job with a listed status",
      (b) =>
        b.insertRow({ company: "A", title: "b", status: "Offer" }, "Closed"),
    ],
    [
      "an Undo of a status that stays",
      (b) =>
        b.undoStatus(
          initech,
          { kind: "restore", previousCell: "Saved" },
          "2026-03-05",
          ["Tech interview"],
          { label: "Saved", category: "Saved" },
        ),
    ],
  ])("leaves Statuses out of the plan of %s", async (_, act) => {
    // Without the tab, a plan that held the list would make it before tidying does.
    const { backend } = open();
    const apply = vi.spyOn(Book.prototype, "apply");
    await act(backend);
    for (const [plan] of apply.mock.calls)
      expect(plan.sides ?? {}).not.toHaveProperty("statuses");
  });
});
