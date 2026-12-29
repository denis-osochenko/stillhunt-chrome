import type { Tone } from "./tone";
import type { TrackerRow } from "./types";

/** The tracker fields the page reads; content never sees the rest of a row. */
export type PageRow = Pick<
  TrackerRow,
  "company" | "title" | "status" | "addedOn"
>;
/** Label colours for the chip, keyed by `toneKey(label)`; no row data. */
export type PageTones = Record<string, Tone>;
/**
 * The only tracker data a content script sees: no notes, salary, link or
 * extra columns. The service stores it under `sh:page`; the content reads it back.
 */
export interface PageSnapshot {
  rows: PageRow[];
  loadedAt: number | null;
  /** Fresh-post window in minutes (add-page HLD §6); 720 when no schema is stored. */
  freshMinutes: number;
  tones: PageTones;
  error?: { code: string; message: string };
  /** Chrome withdrew access to the tracker file: the rows are the last good copy (excel HLD §5). */
  access?: "missing";
}
