/** Excel PRD M9: changes to one of two rows of the same job reach exactly that row. */
import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { FakeHandles } from "@@/test/fakes/excel/handle-store";
import { twin, twinTracker } from "@@/test/fakes/excel/twin-tracker";
import { must } from "@@/test/helpers/must";
import { stored } from "@@/test/helpers/tracker-service";
import { excelProvider } from "@/backends/excel/provider";
import type { StatusResult, WriteOp } from "@/backends/types";
import type { TrackerRow } from "@/tracker/types";
import { createBackendFactory } from "./backend-factory";
import { writeBackendConfig } from "./backend-config";
import { TrackerService } from "./tracker-service";

async function setup(
  statuses: [string, string],
  notes: [string, string] = ["first", "second"],
) {
  const file = twinTracker([
    [twin(statuses[0]), notes[0]],
    [twin(statuses[1]), notes[1]],
    [["Globex", "Analyst", "Applied", "2026-03-01"], "other"],
  ]);
  await writeBackendConfig({ type: "excel", id: "a", name: "jobs.xlsx" });
  const service = new TrackerService({
    backends: createBackendFactory({
      providers: [
        excelProvider({
          handles: new FakeHandles({ a: file }),
          sleep: async () => undefined,
        }),
      ],
    }),
    now: () => 1000,
  });
  await service.load();
  return service;
}

const rows = async () => must(await stored()).rows;
const withNotes = async (notes: string): Promise<TrackerRow> =>
  must((await rows()).find((r) => r.notes === notes));
const summary = async () =>
  (await rows())
    .map((r) => [r.notes, r.title, r.status.join(), r.salary ?? ""].join("|"))
    .sort();
const move = (row: TrackerRow, label: string, from: string): WriteOp => ({
  type: "setStatus",
  ref: row.ref,
  label,
  expected: [from],
});
const set = (row: TrackerRow, header: string, value: string): WriteOp => ({
  type: "updateCells",
  ref: row.ref,
  changes: { [header]: value },
  expected: {},
});

beforeEach(() => {
  fakeBrowser.reset();
});

describe("twin rows in an Excel tracker", () => {
  it("takes a move, then salary, then a rename on the second row", async () => {
    const service = await setup(["Saved", "Applied"]);
    const ops = [
      async () => move(await withNotes("second"), "Tech interview", "Applied"),
      async () => set(await withNotes("second"), "Salary", "90000"),
      async () => set(await withNotes("second"), "Title", "Engineer II"),
    ];
    for (const op of ops)
      expect((await service.write(await op())).status).toBe("done");
    expect(await summary()).toEqual([
      "first|Engineer|Saved|",
      "other|Analyst|Applied|",
      "second|Engineer II|Tech interview|90000",
    ]);
  });

  it("saves quick changes made before the first is saved, across the sort", async () => {
    const service = await setup(["Applied", "Applied"]);
    // All three from the same rows, as a page sends them without waiting.
    const row = await withNotes("first");
    const outcomes = await Promise.all(
      [
        move(row, "Tech interview", "Applied"),
        move(row, "Offer", "Tech interview"),
        set(row, "Salary", "90000"),
      ].map((op) => service.write(op)),
    );
    expect(outcomes.map((o) => o.status)).toEqual(["done", "done", "done"]);
    expect(await summary()).toEqual([
      "first|Engineer|Offer|90000",
      "other|Analyst|Applied|",
      "second|Engineer|Applied|",
    ]);
  });

  it("keeps quick changes to one row when the two rows are equal", async () => {
    const service = await setup(["Applied", "Applied"], ["same", "same"]);
    const row = must((await rows()).find((r) => r.company === "Acme"));
    await Promise.all(
      [move(row, "Offer", "Applied"), set(row, "Salary", "90000")].map((op) =>
        service.write(op),
      ),
    );
    expect(await summary()).toEqual([
      "other|Analyst|Applied|",
      "same|Engineer|Applied|",
      "same|Engineer|Offer|90000",
    ]);
  });

  it("undoes a move on the row that was moved", async () => {
    const service = await setup(["Applied", "Applied"]);
    const before = await summary();
    const row = await withNotes("second");
    const moved = await service.write(move(row, "Offer", "Applied"));
    expect(moved.status).toBe("done");
    if (moved.status !== "done") return;
    const { transition } = moved.result as StatusResult;
    const undone = await service.write({
      type: "undoStatus",
      ref: (await withNotes("second")).ref,
      undo: transition.undo,
      updatedOn: row.updatedOn ?? "",
      expected: ["Offer"],
    });
    expect(undone.status).toBe("done");
    expect(await summary()).toEqual(before);
  });
});
