/** Two rows that share Company and Title (PRD §8.2): each is changed on its own, never the other one. */
import { describe, expect, it, vi } from "vitest";
import { FakeFile, fakeHandles } from "@@/test/fakes/excel/file";
import { workbookBytes } from "@@/test/fakes/excel/workbook";
import { must } from "@@/test/helpers/must";
import { rowKey } from "@/tracker/keys";
import type { TrackerRow } from "@/tracker/types";
import { ExcelBackend } from "./backend";
import { TrackerFile } from "./file";
import { Workbook } from "./workbook";

const HEAD = ["Company", "Title", "Status", "Updated on", "Notes"];
type Job = [title: string, status: string, day: string, notes: string];
const FIRST: Job = ["B", "Saved", "2026-12-03", "first"];
const SECOND: Job = ["B", "Saved", "2026-12-02", "second"];

const bytesOf = (jobs: Job[]) =>
  workbookBytes({
    sheets: [{ title: "Jobs", rows: [HEAD, ...jobs.map((j) => ["A", ...j])] }],
  });
const backendOf = (file: FakeFile) =>
  new ExcelBackend(new TrackerFile(fakeHandles({ a: file }), "a"), {
    today: () => "2026-12-22",
  });
async function setup(...jobs: Job[]) {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const file = new FakeFile(await bytesOf(jobs));
  const backend = backendOf(file);
  const { rows } = await backend.load();
  file.writes = 0;
  return { file, backend, rows: rows.map((r) => ({ ...r })) };
}
const at = (rows: TrackerRow[], i: number) => must(rows[i]);
/** Title, Status and Notes of every job in the file. */
const jobs = async (file: FakeFile) =>
  (await Workbook.open(file.bytes)).doc.tables.main
    .slice(1)
    .map((r) => [r[1], r[2], r[4]].join("|"));

describe("jobs of an Excel tracker that share Company and Title", () => {
  it.each([
    [0, ["B2|Saved|first", "B|Saved|second"]],
    [1, ["B|Saved|first", "B2|Saved|second"]],
  ])("renames row %i and leaves the other one", async (i, want) => {
    const { file, backend, rows } = await setup(FIRST, SECOND);
    await backend.updateCells(at(rows, i).ref, { Title: "B2" }, { Title: "B" });
    expect(await jobs(file)).toEqual(want);
    const after = await backend.load();
    expect(after.rows.map((r) => r.ref.key).sort()).toEqual([
      rowKey("A", "B"),
      rowKey("A", "B2"),
    ]);
  });

  it("edits, moves and undoes the second one, and gives the key it has in the next read", async () => {
    const { file, backend, rows } = await setup(FIRST, SECOND);
    const second = at(rows, 1);
    const edited = await backend.updateCells(
      second.ref,
      { Notes: "mine" },
      { Notes: "second" },
    );
    expect(await jobs(file)).toEqual(["B|Saved|first", "B|Saved|mine"]);
    expect((await backend.load()).rows[1]?.ref).toEqual(edited);

    const moved = await backend.setStatus(edited, "Applied", ["Saved"]);
    const after = await backendOf(file).load();
    const mine = must(after.rows.find((r) => r.notes === "mine"));
    expect(mine.status).toEqual(["Applied"]);
    expect(moved.ref).toEqual(mine.ref);
    expect(after.rows.find((r) => r.notes === "first")?.status).toEqual([
      "Saved",
    ]);

    const back = await backend.undoStatus(
      moved.ref,
      moved.transition.undo,
      "2026-12-02",
      ["Applied"],
    );
    expect(back.key).toBe(edited.key);
    expect(await jobs(file)).toEqual(["B|Saved|first", "B|Saved|mine"]);
  });

  it("two rows that are the same: one changes, and its old key does not mean the other", async () => {
    const { file, backend, rows } = await setup(FIRST, FIRST);
    await backend.updateCells(at(rows, 1).ref, { Notes: "x" }, {});
    expect(await jobs(file)).toEqual(["B|Saved|first", "B|Saved|x"]);
    // Made on the page before the answer to the first change arrived.
    await backend.setStatus(at(rows, 1).ref, "Applied", ["Saved"]);
    const after = (await backend.load()).rows;
    expect(after.find((r) => r.notes === "x")?.status).toEqual(["Applied"]);
    expect(after.find((r) => r.notes === "first")?.status).toEqual(["Saved"]);
    // A restarted worker does not know what became of it.
    file.writes = 0;
    await expect(
      backendOf(file).updateCells(at(rows, 1).ref, { Notes: "y" }, {}),
    ).rejects.toMatchObject({
      code: "AmbiguousRow",
      message: "This job was changed in the file. Try again.",
    });
    expect(file.writes).toBe(0);
  });

  it("finds the job after the rows changed places, and refuses it after it changed", async () => {
    const { file, backend, rows } = await setup(FIRST, SECOND);
    file.bytes = await bytesOf([SECOND, FIRST]);
    await backend.updateCells(at(rows, 1).ref, { Title: "B2" }, { Title: "B" });
    expect((await jobs(file)).sort()).toEqual([
      "B2|Saved|second",
      "B|Saved|first",
    ]);

    file.bytes = await bytesOf([["B", "Offer", "2026-12-04", "other"], SECOND]);
    file.writes = 0;
    await expect(
      backend.updateCells(at(rows, 0).ref, { Title: "B3" }, { Title: "B" }),
    ).rejects.toMatchObject({ code: "AmbiguousRow" });
    expect(file.writes).toBe(0);
  });

  it("takes another spelling of the name they share", async () => {
    const { file, backend, rows } = await setup(FIRST, SECOND);
    await backend.updateCells(at(rows, 1).ref, { Title: "b" }, { Title: "B" });
    expect(await jobs(file)).toEqual(["B|Saved|first", "b|Saved|second"]);
  });

  it("refuses a name another job has, also when that name is there twice", async () => {
    const { backend, rows } = await setup(FIRST, SECOND, [
      "C",
      "Saved",
      "2026-12-01",
      "",
    ]);
    await expect(
      backend.updateCells(at(rows, 1).ref, { Title: "c" }, {}),
    ).rejects.toMatchObject({ code: "Duplicate" });
    await expect(
      backend.updateCells(at(rows, 2).ref, { Title: "b" }, {}),
    ).rejects.toMatchObject({ code: "Duplicate" });
    await expect(
      backend.insertRow({ company: "A", title: "B" }),
    ).rejects.toMatchObject({ code: "Duplicate" });
  });
});
