/** excel LLD §5: a row of a twin pair is written only while it can be told from the other. */
import { describe, expect, it } from "vitest";
import { twin, twinTracker } from "@@/test/fakes/excel/twin-tracker";
import type { FakeFile } from "@@/test/fakes/excel/fake-file";
import { must } from "@@/test/helpers/must";
import { ExcelBackend } from "./backend";
import { TrackerFile } from "./tracker-file";

const sleep = async () => undefined;
const open = (file: FakeFile) =>
  new ExcelBackend(async () => new TrackerFile(file, sleep), { sleep });
const acme = async (backend: ExcelBackend) =>
  (await backend.load()).rows.filter((r) => r.company === "Acme");
const applied = (first: string, second: string) =>
  twinTracker([
    [twin("Applied"), first],
    [twin("Applied"), second],
  ]);

describe("twin rows", () => {
  it("refuses a row another program changed, and writes nothing", async () => {
    const file = applied("first", "second");
    const backend = open(file);
    const [, second] = await acme(backend);
    file.change(applied("first", "rewritten").bytes);
    const saves = file.saves;
    await expect(
      backend.updateCells(must(second).ref, { Salary: "1" }, {}),
    ).rejects.toMatchObject({ code: "RowNotFound" });
    expect(file.saves).toBe(saves);
  });

  it("never takes the equal twin for an edited row after a restart", async () => {
    const file = applied("same", "same");
    const before = open(file);
    const [first] = await acme(before);
    await before.updateCells(must(first).ref, { Salary: "1" }, {});
    await expect(
      open(file).updateCells(must(first).ref, { Salary: "2" }, {}),
    ).rejects.toMatchObject({ code: "RowNotFound" });
  });

  it("gives the edited row the key it had, so a ref to it still works", async () => {
    const backend = open(applied("first", "second"));
    const [, second] = await acme(backend);
    const ref = must(second).ref;
    const next = await backend.updateCells(ref, { Salary: "1" }, {});
    expect(next.key).toBe(ref.key);
    await backend.updateCells(ref, { Salary: "2" }, {});
    expect(
      (await acme(backend)).map((r) => [r.notes, r.salary]),
    ).toContainEqual(["second", "2"]);
  });

  it("finds unchanged rows again after a restart", async () => {
    const file = applied("first", "second");
    const [, second] = await acme(open(file));
    await open(file).updateCells(must(second).ref, { Salary: "1" }, {});
    const found = await acme(open(file));
    expect(found.map((r) => [r.notes, r.salary])).toContainEqual([
      "second",
      "1",
    ]);
  });

  it("refuses to add a third row of the job", async () => {
    const backend = open(applied("first", "second"));
    await expect(
      backend.insertRow({ company: "Acme", title: "Engineer" }),
    ).rejects.toMatchObject({ code: "Duplicate" });
  });

  it("refuses a rename onto the job of a twin pair", async () => {
    const backend = open(
      twinTracker([
        [twin("Applied"), "first"],
        [twin("Applied"), "second"],
        [["Globex", "Analyst", "Applied", "2026-03-01"], "other"],
      ]),
    );
    const other = must(
      (await backend.load()).rows.find((r) => r.company === "Globex"),
    );
    await expect(
      backend.updateCells(
        other.ref,
        { Company: "Acme", Title: "Engineer" },
        {},
      ),
    ).rejects.toMatchObject({ code: "Duplicate" });
  });
});
