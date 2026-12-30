import { describe, expect, it } from "vitest";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { resolveRow } from "@/tracker/rows";
import type { Cell } from "@/tracker/parse";
import { parseDocument, type TrackerDocument } from "../ops/table-ops";
import { TwinKeys } from "./twins";

/** A document of rows of one job, each with its notes. */
const docOf = (
  notes: string[],
  o: { formulas?: Set<string>; extra?: Cell } = {},
): TrackerDocument => ({
  tables: {
    main: [
      [...STANDARD_COLUMNS, "Days"],
      ...notes.map((n) => [
        "Acme",
        "Engineer",
        "",
        "",
        "",
        "",
        "",
        n,
        o.extra ?? "",
      ]),
    ],
    statuses: [],
    categories: [],
    settings: [],
  },
  rules: [],
  ...(o.formulas ? { formulas: o.formulas } : {}),
});
const refs = (doc: TrackerDocument) =>
  parseDocument(doc).rows.map((r) => r.ref);
const keys = (doc: TrackerDocument) => refs(doc).map((r) => r.key);

describe("TwinKeys", () => {
  it("gives each row of a job a key that finds it, equal rows too", () => {
    const doc = new TwinKeys().read(docOf(["a", "a", "b"]));
    expect(new Set(keys(doc)).size).toBe(3);
    for (const ref of refs(doc))
      expect(resolveRow(parseDocument(doc).rows, ref)).toMatchObject({
        ok: true,
        row: { ref },
      });
  });

  it("leaves the key of a job's only row alone", () => {
    const doc = docOf(["a"]);
    expect(keys(new TwinKeys().read(doc))).toEqual(keys(doc));
  });

  it("follows rows that move", () => {
    const twins = new TwinKeys();
    const [a, b] = keys(twins.read(docOf(["a", "b"])));
    expect(keys(twins.read(docOf(["b", "a"])))).toEqual([b, a]);
  });

  it("keeps the written row's key, also when it now equals the other", () => {
    const twins = new TwinKeys();
    const [a, b] = keys(twins.read(docOf(["a", "b"])));
    const written = { key: a as string, rowNumber: 3 };
    expect(keys(twins.read(docOf(["b", "b"]), written))).toEqual([b, a]);
  });

  it("gives a row changed elsewhere a key that no row had", () => {
    const twins = new TwinKeys();
    const [a, b] = keys(twins.read(docOf(["a", "b"])));
    const [first, second] = keys(twins.read(docOf(["a", "c"])));
    expect(first).toBe(a);
    expect(second).not.toBe(b);
  });

  it("never gives the key of a row that is gone to the row that now looks like it", () => {
    const twins = new TwinKeys();
    const [a, b] = keys(twins.read(docOf(["a", "b"])));
    // The first row is written and becomes "c": it keeps the key made from "a".
    const written = { key: a as string, rowNumber: 2 };
    expect(keys(twins.read(docOf(["c", "b"]), written))).toEqual([a, b]);
    // Another program rewrites it, and makes the other row read "a".
    const [, second] = keys(twins.read(docOf(["d", "a"])));
    expect(second).not.toBe(a);
  });

  it("tells apart rows that differ only in a formula's value", () => {
    const formulas = new Set(["1:8", "2:8"]);
    const twins = new TwinKeys();
    const doc = docOf(["a", "a"], { formulas, extra: "x" });
    (doc.tables.main[2] as Cell[])[8] = "y";
    const [x, y] = keys(twins.read(doc));
    // Another program swaps the two rows.
    const [header, first, second] = doc.tables.main as [Cell[], Cell[], Cell[]];
    const swapped = {
      ...doc,
      tables: { ...doc.tables, main: [header, second, first] },
    };
    expect(keys(twins.read(swapped))).toEqual([y, x]);
  });
});
