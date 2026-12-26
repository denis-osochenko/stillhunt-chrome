import { describe, expect, it } from "vitest";
import { must } from "@@/test/helpers/must";
import { settingsSnap } from "@@/test/helpers/settings";
import {
  buildRows,
  createRowIds,
  currentDetails,
  pickBase,
  removedFrom,
  shows,
  waitingDetails,
} from "./row-list";

const d = (name: string, value = "") => ({ name, value });

describe("row-list: pickBase", () => {
  const prop = settingsSnap({ loadedAt: 5 });

  const own = (loadedAt: number | null, seen = prop) => ({
    copy: settingsSnap({ loadedAt }),
    seen,
  });

  it("takes the prop without a copy of its own and when that is older", () => {
    expect(pickBase(prop, null)).toBe(prop);
    expect(pickBase(prop, own(4))).toBe(prop);
    expect(pickBase(prop, own(null))).toBe(prop);
  });

  it("takes the one that came last on a tie", () => {
    const later = own(5);
    expect(pickBase(prop, later)).toBe(later.copy);
    expect(pickBase(prop, own(5, settingsSnap()))).toBe(prop);
  });

  it("takes the newer copy of its own, of the same tracker only", () => {
    const newer = own(6, settingsSnap());
    expect(pickBase(prop, newer)).toBe(newer.copy);
    const other = settingsSnap({
      loadedAt: 6,
      source: { name: "Other", id: "sheet2" },
    });
    expect(pickBase(prop, { copy: other, seen: prop })).toBe(prop);
  });
});

describe("row-list: waiting changes", () => {
  it("apply to the details in order; row writes of the board do not count", () => {
    const base = { key: "", attempts: 1, type: "changeDetails" as const };
    const snap = settingsSnap({
      details: [d("A")],
      pending: [
        {
          ...base,
          id: "1",
          change: { kind: "setValue", name: "A", value: "new" },
        },
        { id: "2", type: "setStatus", key: "k", label: "x", attempts: 0 },
        { ...base, id: "3", change: { kind: "rename", name: "A", to: "B" } },
      ],
    });
    expect(waitingDetails(snap).map((p) => p.id)).toEqual(["1", "3"]);
    expect(currentDetails(snap)).toEqual([d("B", "new")]);
    expect(currentDetails(settingsSnap())).toEqual([]);
  });

  it.each([
    [{ kind: "add", name: "a", value: "1" }, true],
    [{ kind: "add", name: "Z", value: "1" }, false],
    [{ kind: "setValue", name: "A", value: "1" }, true],
    [{ kind: "setValue", name: "A", value: "2" }, false],
    [{ kind: "rename", name: "Q", to: "A" }, true],
    [{ kind: "rename", name: "A", to: "Q" }, false],
    [{ kind: "remove", name: "Q" }, true],
    [{ kind: "remove", name: "A" }, false],
  ] as const)("shows(%o) is %s for a list with A = 1", (change, shown) => {
    expect(shows([d("A", "1")], change)).toBe(shown);
  });
});

describe("row-list: ids", () => {
  it("keeps an id by the folded name", () => {
    const ids = createRowIds();
    const [a, b] = ids.assign([d("A"), d("B")]);
    expect(a?.id).not.toBe(b?.id);
    expect(ids.assign([d("b"), d("  a ")]).map((e) => e.id)).toEqual([
      b?.id,
      a?.id,
    ]);
  });

  it("gives a registered new name the same id, before and after it shows", () => {
    const ids = createRowIds();
    const id = must(ids.assign([d("A")])[0]).id;
    ids.register("B", id);
    expect(must(ids.assign([d("A")])[0]).id).toBe(id);
    expect(must(ids.assign([d("B")])[0]).id).toBe(id);
  });

  it("takes a registration back", () => {
    const ids = createRowIds();
    const id = must(ids.assign([d("A")])[0]).id;
    ids.register("B", id)();
    const [a, b] = ids.assign([d("A"), d("B")]);
    expect(a?.id).toBe(id);
    expect(b?.id).not.toBe(id);
  });

  it("never gives two entries one id: the latest name keeps it", () => {
    const ids = createRowIds();
    const id = must(ids.assign([d("A")])[0]).id;
    ids.register("B", id);
    const [a, b] = ids.assign([d("A"), d("B")]);
    expect(b?.id).toBe(id);
    expect(a?.id).not.toBe(id);
  });
});

describe("row-list: buildRows", () => {
  const entries = [
    { id: 1, detail: d("A", "1") },
    { id: 2, detail: d("B") },
  ];
  const state = {
    entries,
    drafts: [] as number[],
    adding: new Set<number>(),
    hidden: new Set<number>(),
    typed: new Map(),
    errors: new Map(),
  };

  it("lays typed text and errors over the saved text", () => {
    const error = { field: "name" as const, text: "No" };
    expect(
      buildRows({
        ...state,
        typed: new Map([[1, { value: "typed" }]]),
        errors: new Map([[2, error]]),
      }),
    ).toEqual([
      { id: 1, saved: d("A", "1"), name: "A", value: "typed", error: null },
      { id: 2, saved: d("B"), name: "B", value: "", error },
    ]);
  });

  it("appends new rows, keeps an added one new until answered and drops hidden ones", () => {
    const rows = buildRows({
      ...state,
      drafts: [2, 3],
      adding: new Set([2]),
      hidden: new Set([1]),
      typed: new Map([[2, { name: "B" }]]),
    });
    expect(rows.map((r) => [r.id, r.saved, r.name])).toEqual([
      [2, null, "B"],
      [3, null, ""],
    ]);
  });
});

describe("row-list: removedFrom", () => {
  it("places the detail below the one above it", () => {
    const list = [d("A"), d("B", "2")];
    expect(removedFrom(list, d("B", "2"))).toEqual({
      name: "B",
      value: "2",
      after: "A",
      gap: 1,
      cells: [],
    });
    expect(removedFrom(list, d("A")).after).toBeNull();
  });
});
