import { describe, expect, it } from "vitest";
import { rowKey } from "@/tracker/keys";
import type { TrackerRow } from "@/tracker/types";
import type { PendingWrite } from "@/service/contract/snapshot";
import { applyPending } from "./pending";

function row(company: string, title: string, over: Partial<TrackerRow> = {}) {
  return {
    ref: { key: rowKey(company, title), rowNumber: 2 },
    company,
    title,
    status: ["Applied"],
    updatedOn: "2026-12-01",
    extra: {},
    ...over,
  } as TrackerRow;
}
const at = (rs: TrackerRow[], i: number) => rs[i] as TrackerRow;
const A = rowKey("Acme", "Dev");
const rows = () => [
  row("Zed", "Ops", { ref: { key: rowKey("Zed", "Ops"), rowNumber: 2 } }),
  row("Acme", "Dev", { ref: { key: A, rowNumber: 3 } }),
];
const TODAY = "2026-12-18";
const set = (label: string, attempts = 0, key = A): PendingWrite => ({
  id: "1",
  type: "setStatus",
  key,
  label,
  attempts,
});

describe("applyPending", () => {
  it("returns the rows untouched for an empty list", () => {
    const r = rows();
    const out = applyPending(r, [], "single", TODAY);
    expect(out.rows).toBe(r);
    expect(out.marks.size).toBe(0);
  });

  it("setStatus in single mode replaces the chain, stamps today and moves the row to the top", () => {
    const { rows: out, marks } = applyPending(
      rows(),
      [set("Offer")],
      "single",
      TODAY,
    );
    expect(at(out, 0).ref.key).toBe(A);
    expect(at(out, 0).status).toEqual(["Offer"]);
    expect(at(out, 0).updatedOn).toBe(TODAY);
    expect(marks.get(A)).toBe("saving");
  });

  it("setStatus in history mode appends unless already last", () => {
    const once = applyPending(rows(), [set("Offer", 1)], "history", TODAY);
    expect(at(once.rows, 0).status).toEqual(["Applied", "Offer"]);
    expect(once.marks.get(A)).toBe("waiting");
    const same = applyPending(rows(), [set("applied")], "history", TODAY);
    expect(at(same.rows, 0).status).toEqual(["Applied"]);
  });

  it("does not mutate the input rows", () => {
    const r = rows();
    const snap = JSON.stringify(r);
    applyPending(r, [set("Offer")], "single", TODAY);
    expect(JSON.stringify(r)).toBe(snap);
  });

  it.each(["single", "history"] as const)(
    "undoStatus restores the chain and date (%s)",
    (mode) => {
      const undo: PendingWrite = {
        id: "2",
        type: "undoStatus",
        key: A,
        previous: ["Wish"],
        updatedOn: "2026-11-30",
        attempts: 0,
      };
      const out = at(applyPending(rows(), [undo], mode, TODAY).rows, 1);
      expect(out.status).toEqual(["Wish"]);
      expect(out.updatedOn).toBe("2026-11-30");
    },
  );

  it("marks saving only for a fresh, unheld entry; a held or retried one is waiting", () => {
    const marks = (p: PendingWrite) => [
      ...applyPending(rows(), [p], "single", TODAY).marks.values(),
    ];
    expect(marks(set("Offer"))).toEqual(["saving"]);
    expect(marks({ ...set("Offer"), held: true })).toEqual(["waiting"]);
    expect(marks(set("Offer", 1))).toEqual(["waiting"]);
  });

  it("undoStatus with an empty date removes updatedOn", () => {
    const undo: PendingWrite = {
      id: "2",
      type: "undoStatus",
      key: A,
      previous: [],
      updatedOn: "",
      attempts: 0,
    };
    const out = at(applyPending(rows(), [undo], "single", TODAY).rows, 1);
    expect(out.status).toEqual([]);
    expect(out.updatedOn).toBeUndefined();
  });

  it.each(["single", "history"] as const)(
    "updateCells sets standard fields and extras (%s)",
    (mode) => {
      const w: PendingWrite = {
        id: "3",
        type: "updateCells",
        key: A,
        changes: { Notes: "hi", Salary: "100k", Referrer: "Bob" },
        attempts: 2,
      };
      const { rows: out, marks } = applyPending(rows(), [w], mode, TODAY);
      expect(at(out, 1).notes).toBe("hi");
      expect(at(out, 1).salary).toBe("100k");
      expect(at(out, 1).extra).toEqual({ Referrer: "Bob" });
      expect(at(out, 1).updatedOn).toBe("2026-12-01");
      expect(marks.get(A)).toBe("waiting");
    },
  );

  it("updateCells with an empty value clears an optional field", () => {
    const r = [row("Acme", "Dev", { notes: "x" })];
    const w: PendingWrite = {
      id: "3",
      type: "updateCells",
      key: A,
      changes: { notes: "" },
      attempts: 0,
    };
    expect(
      at(applyPending(r, [w], "single", TODAY).rows, 0).notes,
    ).toBeUndefined();
  });

  it("a Company edit recomputes the key, and a later setStatus by the new key applies", () => {
    const edit: PendingWrite = {
      id: "3",
      type: "updateCells",
      key: A,
      changes: { Company: "Acme Inc" },
      attempts: 0,
    };
    const newKey = rowKey("Acme Inc", "Dev");
    const { rows: out, marks } = applyPending(
      rows(),
      [edit, set("Offer", 1, newKey)],
      "single",
      TODAY,
    );
    expect(at(out, 0).ref).toEqual({ key: newKey, rowNumber: 3 });
    expect(at(out, 0).status).toEqual(["Offer"]);
    expect(marks.get(newKey)).toBe("waiting");
    expect(marks.has(A)).toBe(false);
  });

  it("a Title edit recomputes the key", () => {
    const edit: PendingWrite = {
      id: "3",
      type: "updateCells",
      key: A,
      changes: { Title: "Lead" },
      attempts: 0,
    };
    expect(
      at(applyPending(rows(), [edit], "single", TODAY).rows, 1).ref.key,
    ).toBe(rowKey("Acme", "Lead"));
  });

  it("insertRow prepends a provisional row, deduped by key", () => {
    const k = rowKey("New", "Role");
    const ins: PendingWrite = {
      id: "4",
      type: "insertRow",
      key: k,
      fields: { company: "New", title: "Role", status: "Wish", addedOn: TODAY },
      attempts: 0,
    };
    const { rows: out, marks } = applyPending(
      rows(),
      [ins, ins],
      "single",
      TODAY,
    );
    expect(out).toHaveLength(3);
    expect(at(out, 0)).toMatchObject({
      company: "New",
      status: ["Wish"],
      addedOn: TODAY,
      ref: { key: k, rowNumber: 0 },
    });
    expect(marks.get(k)).toBe("saving");
    const existing: PendingWrite = {
      ...ins,
      key: A,
      fields: { company: "Acme", title: "Dev" },
    };
    expect(applyPending(rows(), [existing], "single", TODAY).rows).toHaveLength(
      2,
    );
  });

  it("ignores entries for unknown keys", () => {
    const out = applyPending(
      rows(),
      [set("Offer", 0, "nope")],
      "single",
      TODAY,
    );
    expect(out.rows).toEqual(rows());
    expect(out.marks.size).toBe(0);
  });

  it.each(["single", "history"] as const)(
    "applying the list twice equals once (%s)",
    (mode) => {
      const k = rowKey("New", "Role");
      const list: PendingWrite[] = [
        {
          id: "4",
          type: "insertRow",
          key: k,
          fields: { company: "New", title: "Role" },
          attempts: 0,
        },
        set("Offer"),
        {
          id: "3",
          type: "updateCells",
          key: A,
          changes: { Notes: "n" },
          attempts: 0,
        },
      ];
      const once = applyPending(rows(), list, mode, TODAY);
      const twice = applyPending(once.rows, list, mode, TODAY);
      expect(twice.rows).toEqual(once.rows);
    },
  );

  describe("fixpoint", () => {
    const Z = rowKey("Zed", "Ops");
    const K = rowKey("New", "Role");
    const ins: PendingWrite = {
      id: "i",
      type: "insertRow",
      key: K,
      fields: { company: "New", title: "Role" },
      attempts: 0,
    };
    const lists: Record<string, PendingWrite[]> = {
      "set then insert": [set("Offer"), ins],
      "insert then set": [ins, set("Offer")],
      "two sets, A then Z": [set("Offer"), set("Offer", 0, Z)],
      "two sets, Z then A": [set("Offer", 0, Z), set("Offer")],
      "set A, set Z, set A": [set("Offer"), set("Wish", 0, Z), set("Rejected")],
    };
    for (const mode of ["single", "history"] as const)
      for (const [name, list] of Object.entries(lists))
        it(`${name} (${mode}): twice equals once, order included`, () => {
          const once = applyPending(rows(), list, mode, TODAY);
          const twice = applyPending(once.rows, list, mode, TODAY);
          expect(twice.rows).toEqual(once.rows);
        });

    it("puts the latest touched row first", () => {
      const out = applyPending(
        rows(),
        [set("Offer"), set("Offer", 0, Z)],
        "single",
        TODAY,
      );
      expect(out.rows.map((r) => r.ref.key)).toEqual([Z, A]);
    });

    it("history: a run whose labels already end the chain is not appended again", () => {
      const list = [set("Offer"), set("Applied")];
      const once = applyPending(rows(), list, "history", TODAY);
      expect(at(once.rows, 0).status).toEqual(["Applied", "Offer", "Applied"]);
      const twice = applyPending(once.rows, list, "history", TODAY);
      expect(at(twice.rows, 0).status).toEqual(["Applied", "Offer", "Applied"]);
    });

    it("history: a write the snapshot already holds is not appended again", () => {
      const held = [row("Acme", "Dev", { status: ["Applied", "Offer"] })];
      const out = applyPending(held, [set("Offer")], "history", TODAY);
      expect(at(out.rows, 0).status).toEqual(["Applied", "Offer"]);
      expect(at(out.rows, 0).updatedOn).toBe(TODAY);
    });
  });

  describe("idempotence: the overlay applied to its own output equals once", () => {
    const K = rowKey("New", "Role");
    const undo: PendingWrite = {
      id: "2",
      type: "undoStatus",
      key: A,
      previous: ["Wish"],
      updatedOn: "2026-11-30",
      attempts: 0,
    };
    const cells: PendingWrite = {
      id: "3",
      type: "updateCells",
      key: A,
      changes: { Notes: "hi", Salary: "100k", Referrer: "Bob" },
      attempts: 2,
    };
    const company: PendingWrite = {
      id: "5",
      type: "updateCells",
      key: A,
      changes: { Company: "Acme Inc" },
      attempts: 0,
    };
    const ins: PendingWrite = {
      id: "4",
      type: "insertRow",
      key: K,
      fields: { company: "New", title: "Role", status: "Wish", addedOn: TODAY },
      attempts: 0,
    };
    const insExisting: PendingWrite = {
      id: "6",
      type: "insertRow",
      key: A,
      fields: { company: "Acme", title: "Dev" },
      attempts: 1,
    };
    const lists: Array<[string, PendingWrite[]]> = [
      ["setStatus", [set("Offer")]],
      ["undoStatus", [undo]],
      ["updateCells", [cells]],
      ["insertRow, new key", [ins]],
      ["insertRow, existing key", [insExisting]],
    ];
    for (const mode of ["single", "history"] as const)
      for (const [name, list] of lists)
        it(`${name} (${mode}): twice equals once, rows and marks`, () => {
          const once = applyPending(rows(), list, mode, TODAY);
          const twice = applyPending(once.rows, list, mode, TODAY);
          expect(twice.rows).toEqual(once.rows);
          expect(twice.marks).toEqual(once.marks);
        });

    // A Company edit recomputes the key, so the second pass no longer finds the
    // entry ("unknown keys are ignored"): the rows still equal once, the marks
    // cannot survive the re-application.
    for (const mode of ["single", "history"] as const)
      it(`a Company edit (${mode}): rows still equal on the second pass`, () => {
        const once = applyPending(rows(), [company], mode, TODAY);
        const twice = applyPending(once.rows, [company], mode, TODAY);
        expect(twice.rows).toEqual(once.rows);
      });
  });

  it("a written entry with attempts or held still reads as saving", () => {
    for (const extra of [{ attempts: 2 }, { held: true as const }]) {
      const p: PendingWrite = { ...set("Offer"), written: true, ...extra };
      const out = applyPending(rows(), [p], "single", TODAY);
      expect([...out.marks.values()]).toEqual(["saving"]);
    }
  });
});

describe("applyPending: twin rows", () => {
  const key = `${rowKey("Acme", "Engineer")}\u0000abc`;
  const edit = (company: string) =>
    applyPending(
      [{ ...row("Acme", "Engineer"), ref: { key, rowNumber: 2 } }],
      [
        {
          id: "1",
          type: "updateCells",
          key,
          changes: { Company: company },
          attempts: 0,
        },
      ],
      "single",
      "2026-12-30",
    ).rows[0]?.ref.key;

  it("keeps a twin's key while its job stays", () => {
    expect(edit("ACME")).toBe(key);
  });

  it("gives a renamed twin the key of its new job", () => {
    expect(edit("Globex")).toBe(rowKey("Globex", "Engineer"));
  });
});
