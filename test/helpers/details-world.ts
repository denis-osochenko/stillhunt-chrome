import { vi } from "vitest";
import { TrackerError, toErrorInfo } from "@/errors";
import { editDetails } from "@/backends/ops/details-ops";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import {
  detailsTable,
  parseDetails,
  type DetailChange,
} from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import type { Services } from "@/ui/shared/services";
import { settingsSnap } from "./settings";

/**
 * A sheet's My details tab behind a worker, for the Settings section: a write
 * changes the tab, a new load is stored, and only then the write is answered.
 */
export function detailsWorld(
  details: readonly (readonly [string, string])[] | null = null,
) {
  let table: Cell[][] =
    details === null
      ? []
      : detailsTable(details.map(([name, value]) => ({ name, value })));
  let loadedAt = 1;
  let offline = false;
  let refuse: TrackerError | null = null;
  let gate: Promise<void> = Promise.resolve();
  let queue: { id: string; change: DetailChange }[] = [];
  const changes: DetailChange[] = [];

  const snapshot = (over: Partial<TrackerSnapshot> = {}): TrackerSnapshot => {
    const base = settingsSnap({ loadedAt, pendingWrites: queue.length });
    const read = parseDetails(table);
    if (base.schema && read) base.schema.details = read;
    return { ...base, ...over };
  };
  let stored = snapshot();
  const load = () => {
    loadedAt++;
    stored = snapshot();
  };
  const run = (change: DetailChange): WriteOutcome => {
    try {
      const e = editDetails(table, change);
      table = e.table;
      return { status: "done", result: e.removed ?? null };
    } catch (e) {
      return { status: "failed", error: toErrorInfo(e) };
    }
  };

  const rpc = vi.fn(async (method: string, params: unknown) => {
    await gate;
    if (method === "tracker.cancelPending") {
      const { id } = params as { id: string };
      const there = queue.some((q) => q.id === id);
      queue = queue.filter((q) => q.id !== id);
      stored = { ...stored, pendingWrites: queue.length };
      return there ? "cancelled" : "notFound";
    }
    if (method !== "tracker.editDetails") return stored;
    const { change } = params as { change: DetailChange };
    changes.push(change);
    if (refuse) return { status: "failed", error: toErrorInfo(refuse) };
    if (offline) {
      const id = `q${changes.length}`;
      queue.push({ id, change });
      stored = { ...stored, pendingWrites: queue.length };
      return {
        status: "queued",
        id,
        error: toErrorInfo(new TrackerError("Offline", "x")),
      };
    }
    const out = run(change);
    load();
    return out;
  });

  return {
    rpc: rpc as unknown as Services["rpc"],
    read: async () => stored,
    snapshot,
    /** Every change the worker was asked for. */
    changes,
    rows: () => table.slice(1).map((r) => r.map(String)),
    /** The user edits the sheet; the next load shows it. */
    edit: (fn: (t: Cell[][]) => void) => fn(table),
    load,
    stored: () => stored,
    offline: (on: boolean) => (offline = on),
    refuse: (e: TrackerError | null) => (refuse = e),
    /** Holds every answer until the returned function is called. */
    pause: () => {
      let release: () => void = () => {};
      gate = new Promise((r) => (release = r));
      return release;
    },
    /** Google is back: the waiting writes run, then a load. */
    drain: () => {
      offline = false;
      for (const q of queue) run(q.change);
      queue = [];
      load();
    },
  };
}
