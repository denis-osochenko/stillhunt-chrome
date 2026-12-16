import { describe, expect, it } from "vitest";
import { SEED_CATEGORIES as C } from "./categories";
import { SEED_LABELS as P } from "./labels";
import { RULE_VERSION, formattingVersion, ruleSpecs } from "./colors";
import { matchesSpec } from "./formulas";
import type { CategoryDef, LabelDef } from "./types";

const color = (name: string): string | null =>
  C.find((c) => c.name === name)?.color ?? null;

/** Colour of the first rule that matches the cell, as the sheet shows it. */
const colorOf = (
  cell: string,
  labels: readonly LabelDef[],
  categories: readonly CategoryDef[],
): string | null =>
  ruleSpecs(labels, categories).find((s) => matchesSpec(cell, s))?.color ??
  null;

describe("rule colours", () => {
  it("a known label of another category after an unknown one keeps its category", () => {
    expect(colorOf("Foo, Rejected", P, C)).toBe(color("Closed"));
    expect(colorOf("Foo, Applied", P, C)).toBeNull();
  });
  it("no In progress category: unknown labels stay uncoloured", () => {
    const cs = C.filter((c) => c.name !== "In progress");
    expect(colorOf("Foo", P, cs)).toBeNull();
  });
  it("In progress without a colour: unknown labels stay uncoloured", () => {
    const cs = C.map((c) =>
      c.name === "In progress" ? { ...c, color: null } : c,
    );
    expect(colorOf("Foo", P, cs)).toBeNull();
  });
  it("In progress is matched by normalised name", () => {
    const cs: CategoryDef[] = [
      { name: "  IN  Progress ", color: "#123456", meaning: "" },
    ];
    expect(colorOf("Foo", [], cs)).toBe("#123456");
  });
  it("a category without colour disables its rule", () => {
    const cs = C.map((c) => (c.name === "Closed" ? { ...c, color: null } : c));
    expect(colorOf("Tech interview, Rejected", P, cs)).toBeNull();
  });
});

describe("ruleSpecs", () => {
  it("seed gives coloured categories in tab order, In progress with the fallback", () => {
    const known = P.map((l) => l.label);
    expect(ruleSpecs(P, C)).toEqual([
      {
        kind: "category",
        category: "Offer",
        labels: ["Offer", "Accepted"],
        color: "#B6D7A8",
      },
      {
        kind: "category",
        category: "Saved",
        labels: ["Saved"],
        color: "#FFF2CC",
      },
      {
        kind: "category",
        category: "In progress",
        labels: [
          "Recruiter screen",
          "HR screening",
          "Tech interview",
          "Take-home",
          "Final interview",
          "References",
        ],
        color: "#D9EAD3",
        fallback: { known },
      },
      {
        kind: "category",
        category: "Closed",
        labels: [
          "Rejected",
          "Withdrawn",
          "No response",
          "Offer declined",
          "Position closed",
        ],
        color: "#E8EAED",
      },
    ]);
  });
  it("known excludes labels with an empty category", () => {
    const specs = ruleSpecs(
      [
        { label: "Offer", category: "Offer" },
        { label: "Ghosted", category: "" },
      ],
      C,
    );
    expect(specs.find((x) => x.fallback)?.fallback?.known).toEqual(["Offer"]);
  });
  it("In progress without labels is still emitted when coloured", () => {
    const specs = ruleSpecs([], C);
    expect(specs.map((x) => x.category)).toEqual(["In progress"]);
    expect(specs[0]?.labels).toEqual([]);
    expect(specs[0]?.fallback).toEqual({ known: [] });
  });
  it("a label category with NBSP, tab or zero-width characters still lands in its rule", () => {
    const cats: CategoryDef[] = [
      { name: "In progress", color: "#111111", meaning: "" },
    ];
    const labels: LabelDef[] = [
      { label: "a1", category: "In\u00A0progress" },
      { label: "a2", category: "In\tprogress" },
      { label: "a3", category: "In pro\u200Bgress" },
    ];
    const spec = ruleSpecs(labels, cats).find(
      (s) => s.category === "In progress",
    );
    expect(spec?.labels).toEqual(["a1", "a2", "a3"]);
  });
  it("only a coloured category with labels yields a rule", () => {
    const cats: CategoryDef[] = [
      { name: "A", color: "#111111", meaning: "" },
      { name: "B", color: null, meaning: "" },
      { name: "C", color: "#333333", meaning: "" },
    ];
    const labels: LabelDef[] = [
      { label: "a1", category: "A" },
      { label: "b1", category: "B" },
    ];
    expect(ruleSpecs(labels, cats)).toEqual([
      { kind: "category", category: "A", labels: ["a1"], color: "#111111" },
    ]);
  });
});

describe("formattingVersion", () => {
  it("is stable, 8 hex chars, and sensitive to input", () => {
    const v = formattingVersion(P, 3, C, 8);
    expect(v).toMatch(/^[0-9a-f]{8}$/);
    expect(formattingVersion([...P], 3, [...C], 8)).toBe(v);
    expect(formattingVersion(P, 4, C, 8)).not.toBe(v);
    expect(
      formattingVersion([...P, { label: "X", category: "Saved" }], 3, C, 8),
    ).not.toBe(v);
  });
  it("ignores a changed Meaning", () => {
    expect(
      formattingVersion(
        P,
        3,
        C.map((c) => ({ ...c, meaning: `${c.meaning} edited` })),
        8,
      ),
    ).toBe(formattingVersion(P, 3, C, 8));
  });
  it("differs when a colour changes", () => {
    expect(
      formattingVersion(
        P,
        3,
        C.map((c) => (c.name === "Offer" ? { ...c, color: "#00FF00" } : c)),
        8,
      ),
    ).not.toBe(formattingVersion(P, 3, C, 8));
  });
  it("differs after renaming a category or swapping two", () => {
    const v = formattingVersion(P, 3, C, 8);
    expect(
      formattingVersion(
        P,
        3,
        C.map((c) => (c.name === "Offer" ? { ...c, name: "Won" } : c)),
        8,
      ),
    ).not.toBe(v);
    const swapped = [...C];
    [swapped[2], swapped[3]] = [C[3] as CategoryDef, C[2] as CategoryDef];
    expect(formattingVersion(P, 3, swapped, 8)).not.toBe(v);
  });
  it("differs when the table width changes (a column was added)", () => {
    expect(formattingVersion(P, 3, C, 8)).not.toBe(
      formattingVersion(P, 3, C, 9),
    );
  });
  it("RULE_VERSION is 8", () => {
    expect(RULE_VERSION).toBe(8);
  });
});
