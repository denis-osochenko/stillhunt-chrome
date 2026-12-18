/** board HLD §7, §8.1–8.2, §8.4: the board's state, its writes and its freshness. The components only render it. */
import type { TrackerErrorInfo } from "../../errors";
import type { WriteOutcome } from "../../service/outcomes";
import type { PendingWrite, TrackerSnapshot } from "../../service/snapshot";
import { todayLocal } from "../../tracker/dates";
import { currentLabel, formatChain, splitStatus } from "../../tracker/status";
import type {
  LocalDate,
  RowRef,
  TrackerRow,
  UndoRecord,
} from "../../tracker/types";
import { describeError } from "../errors";
import type { Services } from "../services";
import { createEdits, send } from "./edits";
import { fold } from "../../tracker/keys";
import { applyPending, buildBoard, type Board, type BoardView } from "./model";
import { noticeOf } from "./notice";
import { readViewState, writeViewState } from "./view-state";

export type { EditResult } from "./edits";
export interface Toast {
  id: number;
  text: string;
  /** The message carries an Undo button (a move just made). */
  undo: boolean;
}

const TOAST_MS = 8000;
const HIGHLIGHT_MS = 2000;
const HIDDEN_MS = 30_000;
const EMPTY: Board = { columns: [], visible: 0, total: 0 };

/** The queue entry the board shows between the click and the stored snapshot (board HLD §4). */
interface InFlight {
  write: PendingWrite;
  /** The RPC has answered: the entry goes as soon as a snapshot is adopted. */
  settled: boolean;
}

/** What Undo needs about the last move (board HLD §8.2). */
interface LastMove {
  toast: number;
  company: string;
  key: string;
  ref: RowRef;
  /** The queue entry id of a move that is still waiting; undefined once saved. */
  id?: string;
  undo: UndoRecord;
  before: string[];
  after: string[];
  updatedOn: LocalDate | "";
}

function conflictText(company: string): string {
  return `${company} changed in the sheet. Showing its current status.`;
}

function reason(company: string, e: TrackerErrorInfo | unknown): string {
  return (e as { code?: string } | null)?.code === "Conflict"
    ? conflictText(company)
    : describeError(e).message;
}

export function createBoard(
  services: Services,
  clock: { now(): number } = { now: () => Date.now() },
) {
  const { rpc, snapshots } = services;

  let snapshot = $state.raw<TrackerSnapshot | null>(null);
  let view = $state.raw<BoardView>({
    query: "",
    date: { kind: "any" },
    lastExpanded: false,
  });
  let selected = $state<string | null>(null);
  let drag = $state<{ key: string } | null>(null);
  /** The message queue: the first is the visible one (board HLD §7). */
  let toasts = $state.raw<Toast[]>([]);
  let highlight = $state<string | null>(null);
  let inFlight = $state.raw<InFlight[]>([]);
  /** Queue entries cancelled by Undo, hidden until a snapshot without them arrives. */
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- replaced, never mutated
  let cancelled = $state.raw<ReadonlySet<string>>(new Set());
  /** Bumped when `today` may have changed: the clock is not reactive. */
  let tick = $state(0);
  /** The last read failed with this (the first load's error shows when there is no snapshot yet). */
  let loadError = $state.raw<unknown>(null);
  let destroyed = false;

  let seq = 0;
  let last: LastMove | null = null;
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- plain bookkeeping
  const shown = new Set<string>(); // failed-write ids already toasted
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- plain bookkeeping
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  let unsubscribe: (() => void) | undefined;
  let hiddenAt: number | null = null;

  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a one-off timestamp
  const today = () => todayLocal(new Date(clock.now()));

  /** The snapshot as the board sees it: queue entries minus the cancelled ones. */
  function effective(s: TrackerSnapshot): TrackerSnapshot {
    return cancelled.size === 0
      ? s
      : {
          ...s,
          pending: (s.pending ?? []).filter((p) => !cancelled.has(p.id)),
        };
  }

  const board = $derived.by<Board>(() => {
    void tick;
    const s = snapshot;
    return s === null
      ? EMPTY
      : buildBoard(
          effective(s),
          view,
          today(),
          inFlight.map((e) => e.write),
        );
  });
  const notice = $derived(noticeOf(snapshot));

  /** The rows with every waiting write applied: refs and `expected` are always taken from these (board HLD §8.1). */
  function rowsNow(): TrackerRow[] {
    const s = snapshot;
    if (s === null || s.schema === null) return [];
    return applyPending(
      s.rows,
      [...(effective(s).pending ?? []), ...inFlight.map((e) => e.write)],
      s.schema.statusMode,
      today(),
    ).rows;
  }
  const rowOf = (key: string) => rowsNow().find((r) => r.ref.key === key);

  /** Starts the 8 s timer of the visible message; the next one starts when it goes. */
  function arm() {
    clearTimeout(toastTimer);
    toastTimer = undefined;
    const head = toasts[0];
    if (head !== undefined)
      toastTimer = setTimeout(() => dismiss(head.id), TOAST_MS);
  }

  function toast(text: string, undo = false): number {
    const id = ++seq;
    const at = undo ? toasts.findIndex((t) => t.undo) : -1;
    const item = { id, text, undo };
    // A new move replaces the previous move's message, shown or waiting (PRD §7.1).
    if (at >= 0) {
      const old = toasts[at];
      if (last?.toast === old?.id) last = null;
      toasts = toasts.map((t, i) => (i === at ? item : t));
    } else toasts = [...toasts, item];
    if (at === 0 || toasts.length === 1) arm();
    return id;
  }

  function dismiss(id: number) {
    const wasHead = toasts[0]?.id === id;
    toasts = toasts.filter((t) => t.id !== id);
    if (last?.toast === id) last = null;
    if (wasHead) arm();
  }

  function later(fn: () => void, ms: number) {
    const t = setTimeout(() => {
      timers.delete(t);
      fn();
    }, ms);
    timers.add(t);
  }

  function track(write: PendingWrite): InFlight {
    const e = { write, settled: false };
    inFlight = [...inFlight, e];
    return e;
  }
  const untrack = (e: InFlight) => (inFlight = inFlight.filter((x) => x !== e));

  /** The snapshot takes over from settled in-flight entries. */
  function dropSettled() {
    if (inFlight.some((e) => e.settled))
      inFlight = inFlight.filter((e) => !e.settled);
  }

  /** A pushed snapshot always wins; a read never replaces a newer one (as the app shell does). */
  function adopt(s: TrackerSnapshot, pushed: boolean) {
    if (
      !pushed &&
      snapshot !== null &&
      (s.loadedAt ?? 0) < (snapshot.loadedAt ?? 0)
    )
      return;
    snapshot = s;
    dropSettled();
    if (cancelled.size > 0) {
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- local lookup
      const ids = new Set((s.pending ?? []).map((p) => p.id));
      // eslint-disable-next-line svelte/prefer-svelte-reactivity -- replaced, never mutated
      cancelled = new Set([...cancelled].filter((id) => ids.has(id)));
    }
    tick++;
    ackFailed();
  }

  /** `fresh`: the user asked for a re-read (board HLD §7), so skip the 30 s cache. */
  async function reload(fresh = false): Promise<void> {
    try {
      adopt(
        await rpc(fresh ? "tracker.refresh" : "tracker.load", undefined),
        false,
      );
      loadError = null;
    } catch (e) {
      loadError = e; // The notice line shows a failed read; what is on the board stays.
    }
    dropSettled();
    tick++;
  }

  /** Failed writes nobody was waiting for: each is shown once, then acknowledged (board HLD §8.4). */
  function ackFailed() {
    const fresh = (snapshot?.failed ?? []).filter((f) => !shown.has(f.id));
    if (fresh.length === 0) return;
    for (const f of [...fresh].reverse()) {
      shown.add(f.id);
      toast(
        f.error.code === "Conflict"
          ? conflictText(f.company)
          : `A change to ${f.company} couldn't be saved: ${describeError(f.error).message}`,
      );
    }
    rpc("tracker.ackFailed", { ids: fresh.map((f) => f.id) }).catch(() => {});
  }

  async function move(key: string, label: string): Promise<void> {
    const row = rowOf(key);
    if (row === undefined) return;
    const now = currentLabel(row.status);
    if (now !== undefined && fold(now) === fold(label)) return; // PRD §7.1
    const before = [...row.status];
    const entry = track({
      id: `inflight:${++seq}`,
      type: "setStatus",
      key,
      label,
      attempts: 0,
    });
    const after = rowOf(key)?.status ?? [label];
    const outcome = await send(() =>
      rpc("tracker.setStatus", { ref: row.ref, label, expected: before }),
    );
    if (outcome.status === "failed") {
      untrack(entry);
      toast(reason(row.company, outcome.error));
      await reload();
      return;
    }
    const t = (
      outcome.status === "done"
        ? (
            outcome.result as {
              transition?: { newCell: string; undo: UndoRecord };
            }
          )?.transition
        : undefined
    ) as { newCell: string; undo: UndoRecord } | undefined;
    const toastId = toast(`Moved ${row.company} to ${label}`, true);
    last = {
      toast: toastId,
      company: row.company,
      key,
      ref: row.ref,
      ...(outcome.status === "queued" ? { id: outcome.id } : {}),
      undo: t?.undo ?? { kind: "restore", previousCell: formatChain(before) },
      before,
      after: t ? splitStatus(t.newCell) : after,
      updatedOn: row.updatedOn ?? "",
    };
    entry.settled = true;
    await reload();
  }

  async function undo(): Promise<void> {
    const u = last;
    if (u === null) return;
    last = null;
    dismiss(u.toast);
    if (u.id !== undefined) {
      const answer = await rpc("tracker.cancelPending", { id: u.id }).catch(
        () => "notFound" as const,
      );
      if (answer === "cancelled") {
        // eslint-disable-next-line svelte/prefer-svelte-reactivity -- replaced, never mutated
        cancelled = new Set([...cancelled, u.id]);
        await reload();
        return;
      }
    }
    const entry = track({
      id: `inflight:${++seq}`,
      type: "undoStatus",
      key: u.key,
      previous: u.before,
      updatedOn: u.updatedOn,
      attempts: 0,
    });
    const outcome = await send(() =>
      rpc("tracker.undoStatus", {
        ref: rowOf(u.key)?.ref ?? u.ref,
        undo: u.undo,
        updatedOn: u.updatedOn,
        expected: u.after,
      }),
    );
    if (outcome.status === "failed") {
      untrack(entry);
      toast(reason(u.company, outcome.error));
    } else entry.settled = true;
    await reload();
  }

  function onVisibility() {
    if (document.visibilityState === "hidden") {
      hiddenAt = clock.now();
      return;
    }
    const away = hiddenAt === null ? 0 : clock.now() - hiddenAt;
    hiddenAt = null;
    tick++; // `today` may have changed while the page was away
    if (away > HIDDEN_MS) void reload();
  }

  const edits = createEdits({
    rpc,
    rowOf,
    nextId: () => `inflight:${++seq}`,
    track,
    untrack,
    reload,
    selected: () => selected,
    select: (key) => (selected = key),
    toast: (text) => void toast(text),
  });

  return {
    get view() {
      return view;
    },
    get selected() {
      return selected;
    },
    set selected(key: string | null) {
      selected = key;
    },
    /** The open card's row with every waiting write applied; undefined when none is open or the row is gone (board HLD §7). */
    get selectedRow(): TrackerRow | undefined {
      return selected === null ? undefined : rowOf(selected);
    },
    /** Every row with the waiting writes applied (duplicate checks). */
    get rows(): TrackerRow[] {
      return rowsNow();
    },
    get drag() {
      return drag;
    },
    set drag(d: { key: string } | null) {
      drag = d;
    },
    /** The message waiting to be shown, in order; the first is the visible one. */
    get toasts() {
      return toasts;
    },
    /** The visible message (board HLD §7: one at a time). */
    get toast(): Toast | null {
      return toasts[0] ?? null;
    },
    get highlight() {
      return highlight;
    },
    get notice() {
      return notice;
    },
    get board() {
      return board;
    },
    get snapshot() {
      return snapshot;
    },
    get loadError() {
      return loadError;
    },
    /** Local today; follows the day tick (board HLD §6). */
    get today() {
      void tick;
      return today();
    },

    /** Reads the stored view and snapshot, subscribes, and asks the worker for a fresh copy. */
    async init(): Promise<void> {
      const state = await readViewState();
      if (destroyed) return;
      view = { ...view, date: state.date, lastExpanded: state.lastExpanded };
      unsubscribe = snapshots.subscribe((s) => adopt(s, true));
      document.addEventListener("visibilitychange", onVisibility);
      const stored = await snapshots.read().catch(() => null);
      if (destroyed) return;
      if (stored !== null) adopt(stored, false);
      await reload();
    },
    destroy() {
      destroyed = true;
      unsubscribe?.();
      document.removeEventListener("visibilitychange", onVisibility);
      clearTimeout(toastTimer);
      for (const t of timers) clearTimeout(t);
      timers.clear();
    },

    /** Updates the view; the date filter and the last column's state are stored, the search text is not (PRD §8.1). */
    setView(patch: Partial<BoardView>) {
      view = { ...view, ...patch };
      if (patch.date !== undefined || patch.lastExpanded !== undefined)
        void writeViewState(view).catch(() => {});
    },
    dismiss,
    move,
    undo,
    edit: edits.edit,
    useMine: edits.useMine,
    /** The add dialog finished: re-read, then highlight the new card for 2 s. */
    async added(outcome: WriteOutcome, ref: { key: string }): Promise<void> {
      if (outcome.status === "failed") return;
      highlight = ref.key;
      later(() => (highlight = null), HIGHLIGHT_MS);
      await reload();
    },
    refresh: () => reload(true),
    ackFailed,
  };
}

export type BoardController = ReturnType<typeof createBoard>;
