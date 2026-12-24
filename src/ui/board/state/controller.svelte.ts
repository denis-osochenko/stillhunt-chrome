/** board HLD §7, §8.1–8.2, §8.4: the board's state, its writes and its freshness. The components only render it. */
import type { TrackerErrorInfo } from "@/errors";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { todayLocal } from "@/tracker/dates";
import { currentLabel, formatChain, splitStatus } from "@/tracker/status";
import type {
  LocalDate,
  RowRef,
  TrackerRow,
  UndoRecord,
} from "@/tracker/types";
import { describeError } from "@/ui/shared/error-text";
import { excelFileState, isExcel } from "@/ui/shared/file-problem";
import type { Services } from "@/ui/shared/services";
import { createEdits, failedSaveText, send } from "./edits";
import { fold } from "@/tracker/keys";
import { buildBoard, cardPlace, type Board, type BoardView } from "../model";
import { msToNextMidnight } from "./midnight";
import { createSiteNudge } from "@/ui/shared/site-nudge.svelte";
import { noticeOf } from "./notice";
import { createOverlay } from "./overlay.svelte";
import { createToasts, type Toast } from "./toast-queue.svelte";
import {
  DEFAULT_VIEW_STATE,
  readViewState,
  writeViewState,
} from "./view-state";

export type { EditResult } from "./edits";
export type { Toast } from "./toast-queue.svelte";

const HIGHLIGHT_MS = 2000;
const HIDDEN_MS = 30_000;
/** PRD §5: reads of the Excel file happen within 2 s of a change made outside. */
const POLL_MS = 2000;
const EMPTY: Board = { columns: [], visible: 0, total: 0 };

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

type Moved = { newCell: string; undo: UndoRecord };

/** PRD §8.2: "sheet" becomes "file" wherever the text speaks about the tracker. */
function conflictText(company: string, excel: boolean): string {
  return `${company} changed in the ${excel ? "file" : "sheet"}. Showing its current status.`;
}

function reason(
  company: string,
  e: TrackerErrorInfo | unknown,
  excel: boolean,
): string {
  return (e as { code?: string } | null)?.code === "Conflict"
    ? conflictText(company, excel)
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
    ...DEFAULT_VIEW_STATE,
    date: { ...DEFAULT_VIEW_STATE.date },
    statuses: [...DEFAULT_VIEW_STATE.statuses],
  });
  let selected = $state<string | null>(null);
  /** Grows when a different card is opened; a rename keeps it. */
  let opened = $state(0);
  let drag = $state<{ key: string } | null>(null);
  const toasts = createToasts();
  let highlight = $state<string | null>(null);
  /** Bumped when `today` may have changed: the clock is not reactive. */
  let tick = $state(0);
  /** The last read failed with this (the first load's error shows when there is no snapshot yet). */
  let loadError = $state.raw<unknown>(null);
  let destroyed = false;

  let last: LastMove | null = null;
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- plain bookkeeping
  const shown = new Set<string>(); // failed-write ids already toasted
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- plain bookkeeping
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let unsubscribe: (() => void) | undefined;
  let hiddenAt: number | null = null;
  let poll: ReturnType<typeof setInterval> | null = null;

  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a one-off timestamp
  const today = () => todayLocal(new Date(clock.now()));

  const overlay = createOverlay(() => snapshot, today);

  const board = $derived.by<Board>(() => {
    void tick;
    const s = snapshot;
    return s === null
      ? EMPTY
      : buildBoard(overlay.effective(s), view, today(), overlay.writes);
  });
  const siteNudge = createSiteNudge(services.sites, () => snapshot);
  const notice = $derived(noticeOf(snapshot, siteNudge.value));

  const rowOf = (key: string) => overlay.rows().find((r) => r.ref.key === key);

  const toast = (text: string, undo = false) => toasts.push(text, undo);

  /** Bumps `tick` just after each local midnight: card ages count whole local days (board HLD §6). */
  function armMidnight() {
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a one-off timestamp
    const ms = msToNextMidnight(new Date(clock.now()));
    later(() => {
      tick++;
      armMidnight();
    }, ms);
  }

  function later(fn: () => void, ms: number) {
    const t = setTimeout(() => {
      timers.delete(t);
      fn();
    }, ms);
    timers.add(t);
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
    overlay.dropSettled();
    overlay.prune(s);
    tick++;
    ackFailed();
    syncPoll();
  }

  /**
   * PRD §5: while an extension page is open and visible, an Excel tracker is
   * read within 2 s of a change made to the file by another program.
   */
  function syncPoll() {
    const want = isExcel(snapshot) && document.visibilityState === "visible";
    if (want && poll === null) poll = setInterval(() => void reload(), POLL_MS);
    else if (!want && poll !== null) {
      clearInterval(poll);
      poll = null;
    }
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
    overlay.dropSettled();
    tick++;
  }

  /** Failed writes nobody was waiting for: each is shown once, then acknowledged (board HLD §8.4). */
  function ackFailed() {
    const fresh = (snapshot?.failed ?? []).filter((f) => !shown.has(f.id));
    if (fresh.length === 0) return;
    for (const f of [...fresh].reverse()) {
      shown.add(f.id);
      toast(
        f.error.code === "Conflict" && f.type === "setStatus"
          ? conflictText(f.company, isExcel(snapshot))
          : failedSaveText(f.company, f.error),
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
    const entry = overlay.track({
      id: overlay.nextId(),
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
      overlay.untrack(entry);
      toast(reason(row.company, outcome.error, isExcel(snapshot)));
      await reload();
      return;
    }
    const t =
      outcome.status === "done"
        ? (outcome.result as { transition?: Moved } | undefined)?.transition
        : undefined;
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
    if (!toasts.list.some((t) => t.id === u.toast)) return; // its message timed out
    toasts.dismiss(u.toast);
    if (u.id !== undefined) {
      const answer = await rpc("tracker.cancelPending", { id: u.id }).catch(
        () => "notFound" as const,
      );
      if (answer === "cancelled") {
        overlay.cancel(u.id);
        await reload();
        return;
      }
    }
    const entry = overlay.track({
      id: overlay.nextId(),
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
      overlay.untrack(entry);
      toast(reason(u.company, outcome.error, isExcel(snapshot)));
    } else entry.settled = true;
    await reload();
  }

  function onVisibility() {
    if (document.visibilityState === "hidden") {
      hiddenAt = clock.now();
      syncPoll();
      return;
    }
    const away = hiddenAt === null ? 0 : clock.now() - hiddenAt;
    hiddenAt = null;
    tick++; // `today` may have changed while the page was away
    syncPoll();
    if (away > HIDDEN_MS) void reload();
  }

  const edits = createEdits({
    rpc,
    rowOf,
    nextId: overlay.nextId,
    track: overlay.track,
    untrack: overlay.untrack,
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
      if (key !== null && key !== selected) opened++;
      selected = key;
    },
    /** Grows when a different card is opened, not on a rename. */
    get opened() {
      return opened;
    },
    /** The open card's row with every waiting write applied; undefined when none is open or the row is gone (board HLD §7). */
    get selectedRow(): TrackerRow | undefined {
      return selected === null ? undefined : rowOf(selected);
    },
    /** The open card's column and pending mark, found even when the search or a filter hides it (board HLD §7). */
    get selectedInfo() {
      void tick;
      return snapshot === null || selected === null
        ? null
        : cardPlace(
            overlay.effective(snapshot),
            selected,
            today(),
            overlay.writes,
          );
    },
    /** Every row with the waiting writes applied (duplicate checks). */
    get rows(): TrackerRow[] {
      return overlay.rows();
    },
    get drag() {
      return drag;
    },
    set drag(d: { key: string } | null) {
      drag = d;
    },
    /** The message waiting to be shown, in order; the first is the visible one. */
    get toasts() {
      return toasts.list;
    },
    /** The visible message (board HLD §7: one at a time). */
    get toast(): Toast | null {
      return toasts.head;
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
      const s = snapshot;
      // PRD §7.1, §7.2: an Excel file with a problem is read-only from the last
      // good copy, whatever the worker's own read-only flag says.
      if (s !== null && excelFileState(s) !== null)
        return { ...s, readOnly: true };
      return s;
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
      view = { ...view, ...state };
      unsubscribe = snapshots.subscribe((s) => adopt(s, true));
      document.addEventListener("visibilitychange", onVisibility);
      armMidnight();
      siteNudge.start();
      const stored = await snapshots.read().catch(() => null);
      if (destroyed) return;
      if (stored !== null) adopt(stored, false);
      await reload();
    },
    destroy() {
      destroyed = true;
      unsubscribe?.();
      siteNudge.stop();
      document.removeEventListener("visibilitychange", onVisibility);
      if (poll !== null) clearInterval(poll);
      poll = null;
      toasts.destroy();
      for (const t of timers) clearTimeout(t);
      timers.clear();
    },

    /** Updates the view; the date filter and the last column's state are stored, the search text is not (PRD §8.1). */
    setView(patch: Partial<BoardView>) {
      view = { ...view, ...patch };
      if (["date", "statuses", "lastExpanded"].some((k) => k in patch))
        void writeViewState(view).catch(() => {});
    },
    dismiss: toasts.dismiss,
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
    allowSite: siteNudge.allow,
    siteNotHere: siteNudge.notHere,
  };
}

export type BoardController = ReturnType<typeof createBoard>;
