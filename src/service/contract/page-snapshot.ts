import { GENERIC_ERROR_MESSAGE } from "@/errors";
import { STORAGE_KEYS, readKey, watchKey } from "@/platform/storage";
import type { PageSnapshot, PageTones } from "@/tracker/page-view";
import { DEFAULT_FRESH_HOURS, resolveFreshHours } from "@/tracker/settings";
import { labelColour, toneFromColour, toneKey } from "@/tracker/tone";
import type { TrackerSnapshot } from "./snapshot";

export type { PageHealth } from "@/sites/types";

function tonesOf(s: TrackerSnapshot): PageTones {
  const tones: PageTones = {};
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
  // Routine, not a failure: the page keeps its normal look (Excel storage PRD §7.1).
  if (s.error?.code === "FileAccess") out.access = "missing";
  else if (s.error)
    out.error = {
      code: s.error.code,
      message:
        s.error.code === "Unknown" ? GENERIC_ERROR_MESSAGE : s.error.message,
    };
  return out;
}

/**
 * Accepts a stored copy without `tones` or `freshMinutes` (older values) as
 * their defaults: an empty map and the 12 h window.
 */
function read(v: unknown): PageSnapshot | null {
  if (
    typeof v !== "object" ||
    v === null ||
    !Array.isArray((v as { rows?: unknown }).rows)
  )
    return null;
  const snap = v as PageSnapshot;
  return {
    ...snap,
    freshMinutes:
      typeof snap.freshMinutes === "number"
        ? snap.freshMinutes
        : DEFAULT_FRESH_HOURS * 60,
    tones: snap.tones && typeof snap.tones === "object" ? snap.tones : {},
  };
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
