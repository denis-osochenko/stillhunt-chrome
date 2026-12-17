import { GENERIC_ERROR_MESSAGE, type TrackerErrorCode } from "../errors";
import { STORAGE_KEYS, readKey, watchKey } from "../platform/storage";
import { resolveFreshHours } from "../tracker/settings";
import {
  labelColour,
  toneFromColour,
  toneKey,
  type Tone,
} from "../tracker/tone";
import type { TrackerSnapshot } from "./snapshot";

export type { PageHealth } from "../sites/types";

/** The only tracker data a content script sees: no notes, salary, link or extra columns. */
export interface PageSnapshot {
  rows: {
    company: string;
    title: string;
    status: string[];
    addedOn?: string;
  }[];
  loadedAt: number | null;
  /** Fresh-post window in minutes (add-page HLD §6); 720 when no schema is stored. */
  freshMinutes: number;
  /** Pill colours of the labels whose category has a sheet colour, keyed by `toneKey(label)`; no row data. */
  tones: Record<string, Tone>;
  error?: { code: TrackerErrorCode; message: string };
}

function tonesOf(s: TrackerSnapshot): Record<string, Tone> {
  const tones: Record<string, Tone> = {};
  const { labels, categories } = s.schema ?? { labels: [], categories: [] };
  for (const def of labels) {
    const tone = toneFromColour(labelColour(labels, categories, def.label));
    if (tone) tones[toneKey(def.label)] = tone;
  }
  return tones;
}

export function toPageSnapshot(s: TrackerSnapshot): PageSnapshot {
  const out: PageSnapshot = {
    rows: s.rows.map((r) => {
      const row: PageSnapshot["rows"][number] = {
        company: r.company,
        title: r.title,
        status: [...r.status],
      };
      if (r.addedOn !== undefined) row.addedOn = r.addedOn;
      return row;
    }),
    loadedAt: s.loadedAt,
    freshMinutes: resolveFreshHours(s.schema).hours * 60,
    tones: tonesOf(s),
  };
  // An Unknown error carries raw exception text (URLs, fetch details); a page never sees it.
  if (s.error)
    out.error = {
      code: s.error.code,
      message:
        s.error.code === "Unknown" ? GENERIC_ERROR_MESSAGE : s.error.message,
    };
  return out;
}

/** Accepts a stored copy without `tones` (older value) as an empty map. */
function read(v: unknown): PageSnapshot | null {
  if (
    typeof v !== "object" ||
    v === null ||
    !Array.isArray((v as { rows?: unknown }).rows)
  )
    return null;
  const snap = v as PageSnapshot;
  return snap.tones && typeof snap.tones === "object"
    ? snap
    : { ...snap, tones: {} };
}

/** Reads sh:page from storage.session; the content script's only view of the tracker. */
export async function readPageSnapshot(): Promise<PageSnapshot | null> {
  const v = await readKey<unknown>("session", STORAGE_KEYS.page);
  return read(v);
}

export function onPageSnapshot(cb: (s: PageSnapshot) => void): () => void {
  return watchKey<unknown>("session", STORAGE_KEYS.page, (v) => {
    const snap = read(v);
    if (snap) cb(snap);
  });
}
