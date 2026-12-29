import { describe, expect, it } from "vitest";
import type { Detail } from "@/tracker/details";
import { alignRows, dirty, newRow, type Row } from "./rows";

const d = (name: string, value = ""): Detail => ({ name, value });
let ids = 0;
const make = (saved: Detail | null): Row => newRow(++ids, saved);
const shown = (rows: Row[]) => rows.map((r) => [r.name, r.value]);

describe("alignRows", () => {
  it("follows the order of the list and keeps each row's identity", () => {
    const rows = [make(d("A", "1")), make(d("B", "2"))];
    const next = alignRows(rows, [d("b", "3"), d("C"), d("A", "1")], make);
    expect(shown(next)).toEqual([
      ["b", "3"],
      ["C", ""],
      ["A", "1"],
    ]);
    expect([next[0], next[2]]).toEqual([rows[1], rows[0]]);
  });

  it("keeps typed text, and the error that goes with it", () => {
    const r = make(d("A", "1"));
    r.name = "typed";
    r.error = { field: "name", text: "No." };
    alignRows([r], [d("A", "2")], make);
    expect(r).toMatchObject({ name: "typed", value: "2" });
    expect(r.error).not.toBeNull();
    r.name = "A";
    alignRows([r], [d("A", "2")], make);
    expect(r.error).toBeNull();
  });

  it("keeps new rows and rows with typed text in their place, and drops the others", () => {
    const typed = make(d("A", "1"));
    typed.value = "typed";
    const rows = [typed, make(d("B")), make(d("C")), make(null)];
    expect(shown(alignRows(rows, [d("C")], make))).toEqual([
      ["A", "typed"],
      ["C", ""],
      ["", ""],
    ]);
    expect(dirty(typed)).toBe(true);
  });
});
