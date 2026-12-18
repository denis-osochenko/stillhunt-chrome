/** The part of BoardView kept under sh:board (board HLD §9.3); the search text is never stored (PRD §8.1). */
import { STORAGE_KEYS, readKey, writeKey } from "../../platform/storage";
import type { BoardView, DateFilter, Preset } from "./model/types";

export type ViewState = Pick<BoardView, "date" | "statuses" | "lastExpanded">;

export const DEFAULT_VIEW_STATE: ViewState = {
  date: { kind: "any" },
  statuses: [],
  lastExpanded: false,
};

const PRESETS: readonly Preset[] = [
  "today",
  "last7",
  "last14",
  "last30",
  "last90",
  "thisMonth",
  "lastMonth",
  "custom",
];

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isDay = (v: unknown): v is string =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

function readDate(v: unknown): DateFilter {
  if (!isObject(v)) return { kind: "any" };
  if (v.kind === "stale") return { kind: "stale" };
  if (
    v.kind === "range" &&
    (v.field === "added" || v.field === "updated") &&
    PRESETS.includes(v.preset as Preset)
  ) {
    const out: DateFilter = {
      kind: "range",
      field: v.field,
      preset: v.preset as Preset,
    };
    if (isDay(v.from)) out.from = v.from;
    if (isDay(v.to)) out.to = v.to;
    return out;
  }
  return { kind: "any" };
}

function readStatuses(v: unknown): string[] {
  return Array.isArray(v) && v.every((x) => typeof x === "string") ? v : [];
}

/** Reads sh:board; anything malformed falls back to the defaults field by field. */
export async function readViewState(): Promise<ViewState> {
  const v = await readKey<unknown>("local", STORAGE_KEYS.board).catch(
    () => undefined,
  );
  if (!isObject(v))
    return { ...DEFAULT_VIEW_STATE, date: { kind: "any" }, statuses: [] };
  return {
    date: readDate(v.date),
    statuses: readStatuses(v.statuses),
    lastExpanded: v.lastExpanded === true,
  };
}

export async function writeViewState(s: ViewState): Promise<void> {
  await writeKey("local", STORAGE_KEYS.board, {
    date: s.date,
    statuses: s.statuses,
    lastExpanded: s.lastExpanded,
  });
}
