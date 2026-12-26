import { describe, expect, it } from "vitest";
import { blankRow, edited, reconcile, type Row } from "./rows";
import { must } from "@@/test/helpers/must";

const list = (...names: string[]) =>
  names.map((name) => ({ name, value: `${name}!` }));
const shown = (rows: Row[]) => rows.map((r) => [r.id, r.saved]);

function ids(from = 10) {
  let n = from;
  return () => ++n;
}

describe("reconcile", () => {
  const rows = () => [blankRow(1, "A", "a"), blankRow(2, "B", "b")];

  it("follows the sheet's order and values, keeping each row's identity", () => {
    const out = reconcile(rows(), list("B", "C", "a"), ids());
    expect(shown(out)).toEqual([
      [2, "B"],
      [11, "C"],
      [1, "a"],
    ]);
    expect(out[2]?.savedValue).toBe("a!");
  });

  it("drops a row the sheet lost unless something is typed in it", () => {
    const before = rows();
    expect(shown(reconcile(before, list("B"), ids()))).toEqual([[2, "B"]]);
    must(before[0]).valueDraft = "typed";
    expect(shown(reconcile(before, list("B"), ids()))).toEqual([
      [1, "A"],
      [2, "B"],
    ]);
  });

  it("keeps new rows at the end", () => {
    const out = reconcile([blankRow(3), ...rows()], list("A", "B", "C"), ids());
    expect(shown(out)).toEqual([
      [1, "A"],
      [2, "B"],
      [11, "C"],
      [3, null],
    ]);
  });

  it("calls a row with typing or an error edited", () => {
    expect(edited(blankRow(1))).toBe(false);
    for (const over of [{ nameDraft: "" }, { valueDraft: "" }, { error: "x" }])
      expect(edited({ ...blankRow(1), ...over })).toBe(true);
  });
});
