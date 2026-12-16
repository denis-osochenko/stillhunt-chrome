import { fold } from "./keys";
import type { Cell } from "./parse";
import type { StandardColumn } from "./types";

export const STANDARD_COLUMNS: readonly StandardColumn[] = [
  "Company",
  "Title",
  "Link",
  "Status",
  "Added on",
  "Updated on",
  "Salary",
  "Notes",
];

export const REQUIRED_COLUMNS: readonly StandardColumn[] = [
  "Company",
  "Title",
  "Status",
];

export function mapHeader(header: Cell[]): {
  columns: Partial<Record<StandardColumn, number>>;
  extraHeaders: string[];
  missing: StandardColumn[];
} {
  const columns: Partial<Record<StandardColumn, number>> = {};
  const extraHeaders: string[] = [];
  const byLower = new Map(STANDARD_COLUMNS.map((c) => [fold(c), c]));
  header.forEach((cell, i) => {
    const h = String(cell ?? "").trim();
    if (h === "") return;
    const std = byLower.get(fold(h));
    if (std) {
      if (columns[std] === undefined) columns[std] = i;
    } else {
      extraHeaders.push(h);
    }
  });
  return {
    columns,
    extraHeaders,
    missing: STANDARD_COLUMNS.filter((c) => columns[c] === undefined),
  };
}
