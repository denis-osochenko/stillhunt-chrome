import { fold } from "./keys";
import type { Cell } from "./parse";
import type { CategoryDef } from "./types";

export const CATEGORIES_TITLE = "Categories";

/** The fallback category of a label with none. */
export const IN_PROGRESS = "In progress";

/** Seed rows of a new Categories tab; the sheet is the source of truth after that. */
export const SEED_CATEGORIES: readonly CategoryDef[] = [
  {
    name: "Offer",
    color: "#B6D7A8",
    meaning: "Got an offer, or accepted one. Congrats!",
  },
  {
    name: "Saved",
    color: "#FFF2CC",
    meaning: "Saved for later, not applied yet",
  },
  { name: "Applied", color: null, meaning: "Applied, waiting for a reply" },
  {
    name: "In progress",
    color: "#D9EAD3",
    meaning: "Screens, interviews or any other step underway",
  },
  {
    name: "Closed",
    color: "#E8EAED",
    meaning: "Ended without a hire, for any reason",
  },
];

const HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export function normalizeHex(v: string): string | null {
  const s = v.trim();
  if (!HEX_RE.test(s)) return null;
  if (s.length === 4) {
    return (
      "#" +
      s
        .slice(1)
        .split("")
        .map((c) => c + c)
        .join("")
        .toUpperCase()
    );
  }
  return s.toUpperCase();
}

function cellToString(v: Cell | undefined): string {
  if (v === null || v === undefined) return "";
  return String(v);
}

export function parseCategories(table: Cell[][]): CategoryDef[] {
  const seen = new Set<string>();
  const out: CategoryDef[] = [];
  for (const row of table.slice(1)) {
    const name = cellToString(row[0]).trim();
    const key = fold(name);
    if (key === "" || seen.has(key)) continue;
    seen.add(key);
    out.push({
      name,
      color: normalizeHex(cellToString(row[1])),
      meaning: cellToString(row[2]).trim(),
    });
  }
  return out;
}

const HEADER = ["Category", "Color", "Meaning"];

export function categoriesTable(
  categories: readonly CategoryDef[],
): string[][] {
  return [HEADER, ...categories.map((c) => [c.name, c.color ?? "", c.meaning])];
}

/** The Categories tab as a new tab holds it: colours are the cells' fills, not text. */
export function categoriesNamesTable(): string[][] {
  return [HEADER, ...SEED_CATEGORIES.map((c) => [c.name, "", c.meaning])];
}

/**
 * `#RRGGBB` of an API colour (channels 0..1, zeros omitted by the API); null
 * for no colour or white, which count as "not coloured".
 */
export function rgbToHex(
  c: { red?: number; green?: number; blue?: number } | undefined,
): string | null {
  if (c === undefined) return null;
  const ch = (v: number | undefined): number =>
    Math.min(255, Math.max(0, Math.round((v ?? 0) * 255)));
  const [r, g, b] = [ch(c.red), ch(c.green), ch(c.blue)];
  if (r === 255 && g === 255 && b === 255) return null;
  return (
    "#" +
    [r, g, b]
      .map((n) => n.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase()
  );
}
