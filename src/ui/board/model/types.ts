import type { Tone } from "@/tracker/tone";
import type { LocalDate, RowRef } from "@/tracker/types";

/** Local view state, persisted under sh:board (board HLD §9.3). */
export interface BoardView {
  query: string;
  date: DateFilter;
  /** Selected labels; "" = No status, [] = any status (board HLD §7). */
  statuses: string[];
  lastExpanded: boolean;
}

export type DateFilter =
  | { kind: "any" }
  | {
      kind: "range";
      field: "added" | "updated";
      preset: Preset;
      from?: LocalDate;
      to?: LocalDate;
    }
  | { kind: "stale" };

export const PRESETS = [
  "today",
  "last7",
  "last14",
  "last30",
  "last90",
  "thisMonth",
  "lastMonth",
  "custom",
] as const;

export type Preset = (typeof PRESETS)[number];

export interface Card {
  /** Unique among the board's cards: `key`, or `key#rowNumber` when another row has the same key. */
  id: string;
  key: string; // RowRef.key
  /** Another row has this key (the sheet holds the company and title twice). */
  duplicate: boolean;
  ref: RowRef;
  company: string;
  title: string; // "" = company-only
  label: string; // current label, "" = none
  tone: Tone | null;
  showPill: boolean;
  ageDays: number | null;
  stale: boolean;
  hasNotes: boolean;
  link: string; // the row's Link cell with waiting writes applied, "" = none
  /** saving: the first attempt is running (no attempt counted, not held); waiting: it failed retryably, was held, or waits behind a failed write. */
  pending: "saving" | "waiting" | null;
  /** Dropped on + New status: shown with a text box for the name (any-status HLD §3.6). */
  naming: boolean;
}

export interface Column {
  id: string; // category name, or "" for No status
  name: string;
  color: string | null;
  labels: string[]; // Statuses order; [] for No status
  cards: Card[]; // visible cards, sheet order
  total: number; // cards before filtering
  last: boolean;
  dropTarget: boolean; // false for No status
}

/** What buildBoard returns (board HLD §6). */
export interface Board {
  columns: Column[];
  visible: number;
  total: number;
}
