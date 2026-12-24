/** Two rows with the same company and title: each is written on its own (Excel HLD §4.7, PRD §8.2). */
import { describe, expect, it } from "vitest";
import { jobKey } from "@/tracker/keys";
import type { TrackerRow } from "@/tracker/types";
import { HEADER, setup } from "@@/test/helpers/excel-tracker";
import { must } from "@@/test/helpers/must";
import { readXlsx } from "@@/test/helpers/xlsx";

const A = ["Acme", "Engineer", "Applied", 46340, 46345, "first"];
const B = ["Acme", "Engineer", "Applied", 46340, 46344, "second"];
const G = ["Globex", "Designer", "Applied", 46330, 46340, "g"];

async function opened(rows: (string | number)[][] = [A, B, G]) {
  const { disk, backend } = await setup({ rows: [HEADER, ...rows] });
  const load = async (): Promise<TrackerRow[]> => (await backend.load()).rows;
  const notes = async (): Promise<unknown[]> =>
    (await readXlsx(disk.bytes)).tables.main
      .slice(1)
      .map((r) => [r[1], r[2], r[5]].join(" "));
  const at = async (note: string): Promise<TrackerRow> =>
    must((await load()).find((r) => r.notes === note));
  return { disk, backend, load, notes, at };
}

describe("rows with the same company and title", () => {
  it("have a key each, that stays with the row", async () => {
    const { load } = await opened();
    const keys = (await load()).map((r) => r.ref.key);
    expect(new Set(keys).size).toBe(3);
    expect(jobKey(must(keys[0]))).toBe("acme\0engineer");
    expect(keys[2]).toBe("globex\0designer");
    expect((await load()).map((r) => r.ref.key)).toEqual(keys);
  });

  it("a rename and an edit change the one they are for, and return its key", async () => {
    const { backend, at, notes, load } = await opened();
    const next = await backend.updateCells(
      (await at("second")).ref,
      { Notes: "changed" },
      { Notes: "second" },
    );
    expect(next).toEqual((await at("changed")).ref);
    expect(await notes()).toEqual([
      "Engineer Applied first",
      "Engineer Applied changed",
      "Designer Applied g",
    ]);
    const renamed = await backend.updateCells(
      next,
      { Title: "Engineer II" },
      { Title: "Engineer" },
    );
    expect(renamed.key).toBe("acme\0engineer ii");
    // On its own again, the other has the plain key.
    expect((await load()).map((r) => r.ref.key).sort()).toEqual([
      "acme\0engineer",
      "acme\0engineer ii",
      "globex\0designer",
    ]);
  });

  it("a move and its undo go to the same row, though the rows are sorted in between", async () => {
    const { backend, at, notes } = await opened();
    const row = await at("second");
    const { ref, transition } = await backend.setStatus(row.ref, "Offer", [
      "Applied",
    ]);
    expect(ref).toEqual({ key: (await at("second")).ref.key, rowNumber: 2 });
    expect((await notes())[0]).toBe("Engineer Offer second");
    await backend.undoStatus(ref, transition.undo, "2026-12-12", ["Offer"]);
    expect(await notes()).toContain("Engineer Applied second");
    expect(await notes()).toContain("Engineer Applied first");
  });

  it("equal rows are told apart too: one changes, the other stays", async () => {
    const { backend, load, notes } = await opened([A, A, G]);
    const [one, two] = await load();
    expect(one?.ref.key).not.toBe(two?.ref.key);
    await backend.updateCells(
      must(two).ref,
      { Notes: "changed" },
      { Notes: "first" },
    );
    expect((await notes()).sort()).toEqual([
      "Designer Applied g",
      "Engineer Applied changed",
      "Engineer Applied first",
    ]);
  });

  it("a row another program changed is refused, never taken for its twin", async () => {
    const { disk, backend, at } = await opened();
    const old = (await at("second")).ref;
    const theirs = await setup({
      rows: [HEADER, A, [...B.slice(0, 5), "theirs"], G],
    });
    disk.replace(theirs.disk.bytes);
    const before = disk.bytes;
    for (const ref of [old, { key: "acme\0engineer", rowNumber: 3 }])
      await expect(
        backend.updateCells(ref, { Notes: "x" }, {}),
      ).rejects.toMatchObject({ code: "AmbiguousRow" });
    expect(disk.bytes).toBe(before);
  });

  it("a third one is still a duplicate, by adding and by renaming", async () => {
    const { backend, at } = await opened();
    await expect(
      backend.insertRow({ company: "ACME", title: "engineer" }),
    ).rejects.toMatchObject({ code: "Duplicate" });
    await expect(
      backend.updateCells(
        (await at("g")).ref,
        { Company: "Acme", Title: "Engineer" },
        {},
      ),
    ).rejects.toMatchObject({ code: "Duplicate" });
  });
});
