import { vi } from "vitest";
import type { TrackerSnapshot } from "@/service/snapshot";
import { SEED_CATEGORIES } from "@/tracker/categories";
import { rowKey } from "@/tracker/keys";
import { SEED_LABELS } from "@/tracker/labels";
import { SEED_SETTINGS } from "@/tracker/settings";
import type { TrackerRow } from "@/tracker/types";
import Board from "@/ui/board/Board.svelte";
import { renderSection } from "./services";

/** The fake "now" of the board tests: 18 Dec 2026, 14:05 local. */
export const NOW = new Date(2026, 11, 18, 14, 5).getTime();

/** A tracker row; `n` is its sheet row number. */
export function row(
  company: string,
  status: string[],
  n: number,
  over: Partial<TrackerRow> = {},
): TrackerRow {
  return {
    ref: { key: rowKey(company, ""), rowNumber: n },
    company,
    title: "",
    status,
    updatedOn: "2026-12-17",
    extra: {},
    ...over,
  };
}

/** A loaded Google Sheets snapshot of `rows`, loaded at NOW. */
export function snap(
  rows: TrackerRow[],
  over: Partial<TrackerSnapshot> = {},
): TrackerSnapshot {
  return {
    backend: "google-sheets",
    source: { name: "My jobs", id: "s1" },
    schema: {
      columns: {},
      extraHeaders: [],
      statusMode: "single",
      labels: [...SEED_LABELS],
      categories: [...SEED_CATEGORIES],
      settings: { ...SEED_SETTINGS },
    },
    rows,
    unknownLabels: [],
    readOnly: false,
    loadedAt: NOW,
    stale: false,
    pendingWrites: 0,
    ...over,
  };
}

/** `snap` with a main tab (id 7) open, as the board's tab actions need. */
export function tabSnap(
  rows: TrackerRow[],
  over: Partial<TrackerSnapshot> = {},
): TrackerSnapshot {
  return snap(rows, { mainTabId: 7, ...over });
}

/** Renders the Board over a fixed snapshot; returns the rpc spy. */
export function mount(s: TrackerSnapshot, extra: Record<string, unknown> = {}) {
  const rpc = vi.fn(async () => s);
  renderSection(
    Board as never,
    {},
    {
      rpc: rpc as never,
      snapshots: {
        read: async () => s,
        subscribe: () => () => {},
        ...extra,
      } as never,
    },
  );
  return rpc;
}
