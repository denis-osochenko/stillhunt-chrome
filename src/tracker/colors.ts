import { fold } from "./keys";
import type { CategoryDef, LabelDef } from "./types";

// 5: the In progress rule also colours a latest label without a valid category (the fallback).
// 6: the formatting pass also rewrites our dropdowns whose source range drifted off row 2.
// 7: the formatting version also covers the table width; a side-tab row is written cell by cell.
// 8: category and label-category names match through fold(), so tab, NBSP and zero-width characters no longer drop a label from its rule.
export const RULE_VERSION = 8;

const IN_PROGRESS = "in progress";

export interface RuleSpec {
  kind: "category";
  category: string;
  labels: string[];
  color: string;
  /** Set on the In progress rule: a latest label outside `known` is coloured too. */
  fallback?: { known: string[] };
}

/**
 * One rule per coloured category (tab order) that has at least one label.
 * The coloured In progress category always gets one, with the fallback for unknown labels.
 */
export function ruleSpecs(
  labels: readonly LabelDef[],
  categories: readonly CategoryDef[],
): RuleSpec[] {
  const specs: RuleSpec[] = [];
  for (const c of categories) {
    if (c.color === null) continue;
    const key = fold(c.name);
    const names = labels
      .filter((l) => fold(l.category) === key)
      .map((l) => l.label);
    const isFallback = key === IN_PROGRESS;
    if (names.length === 0 && !isFallback) continue;
    const spec: RuleSpec = {
      kind: "category",
      category: c.name,
      labels: names,
      color: c.color,
    };
    if (isFallback) {
      spec.fallback = {
        known: labels.filter((l) => l.category !== "").map((l) => l.label),
      };
    }
    specs.push(spec);
  }
  return specs;
}

/** Columns up to the last non-empty header cell: the colour rules' width. */
export function headerWidth(header: readonly unknown[]): number {
  return header.reduce<number>(
    (w, cell, i) => (String(cell ?? "").trim() !== "" ? i + 1 : w),
    0,
  );
}

// FNV-1a 32-bit over the UTF-16 code units of the JSON string; lowercase hex, 8 chars.
export function formattingVersion(
  labels: readonly LabelDef[],
  statusColumnIndex: number,
  categories: readonly CategoryDef[],
  width: number,
  /** The form of the rules when it is not the Sheets one (excel LLD §4.5). */
  dialect?: "file1",
): string {
  const s = JSON.stringify([
    RULE_VERSION,
    statusColumnIndex,
    labels,
    categories.map((c) => [c.name, c.color]),
    width,
    ...(dialect === undefined ? [] : [dialect]),
  ]);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}
