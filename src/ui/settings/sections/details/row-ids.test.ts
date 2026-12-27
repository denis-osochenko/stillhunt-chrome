import { describe, expect, it } from "vitest";
import { createRowIds } from "./row-ids";

const d = (...names: string[]) => names.map((name) => ({ name, value: "" }));
const ids = (list: Array<{ id: number }>) => list.map((r) => r.id);

describe("createRowIds", () => {
  it("a name keeps its row, whatever its case and place", () => {
    const r = createRowIds();
    expect(ids(r.assign(d("A", "B")))).toEqual([1, 2]);
    expect(ids(r.assign(d("b", "C", "a")))).toEqual([2, 3, 1]);
  });

  it("a renamed row keeps its id once the new name means it", () => {
    const r = createRowIds();
    r.assign(d("A", "B"));
    r.set("Z", 1);
    expect(ids(r.assign(d("Z", "B")))).toEqual([1, 2]);
  });

  it("no id is used twice while two names mean one row", () => {
    const r = createRowIds();
    r.assign(d("A"));
    r.set("Z", 1);
    expect(ids(r.assign(d("A", "Z")))).toEqual([1, 2]);
  });

  it("forgets a name only for the row that had it", () => {
    const r = createRowIds();
    r.assign(d("A"));
    r.forget("A", 9);
    expect(ids(r.assign(d("A")))).toEqual([1]);
    r.forget("a", 1);
    expect(ids(r.assign(d("A")))).toEqual([2]);
  });
});
