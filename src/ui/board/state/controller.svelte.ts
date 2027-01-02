/** board HLD §7, §8.1–8.2, §8.4: the board's state, its writes and its freshness. The components only render it. */
import { isShut, type TrackerErrorInfo } from "@/errors";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type {
  PendingWrite,
  TrackerSnapshot,
} from "@/service/contract/snapshot";
import { todayLocal } from "@/tracker/dates";
import type { TrackerRow } from "@/tracker/types";
import { createFileAccess } from "@/ui/storage/access.svelte";
import { storageOf } from "@/ui/storage";
import { shownSchema, unlisted } from "@/ui/statuses/shown-schema";
import { canWrite } from "@/ui/shared/can-write";
import type { Services } from "@/ui/shared/services";
import { createEdits, failedSaveText } from "./edits";
import { createMoves } from "./moves";
import { createNaming } from "./naming.svelte";
import {
  buildBoard,
  cardPlace,
  reuseBoard,
  type Board,
  type BoardView,
} from "../model";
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
const EMPTY: Board = { columns: [], visible: 0, total: 0 };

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

  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- plain bookkeeping
  const shown = new Set<string>(); // failed-write ids already toasted
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- plain bookkeeping
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let unsubscribe: (() => void) | undefined;
  let hiddenAt: number | null = null;

  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- a one-off timestamp
  const today = () => todayLocal(new Date(clock.now()));

  const overlay = createOverlay(() => snapshot, today);

  /** The statuses that exist, waiting changes included (any-status HLD §3.4). */
  const schema = $derived(
    shownSchema(
      snapshot === null ? null : overlay.effective(snapshot),
      overlay.writes,
    ),
  );
  /** The queue's changes, then those on their way to it. */
  const waiting = (): PendingWrite[] =>
    snapshot === null
      ? []
      : [...(overlay.effective(snapshot).pending ?? []), ...overlay.writes];
  /** The snapshot the board is built from: waiting changes place their cards by the shown schema. */
  const source = () =>
    snapshot === null ? null : { ...overlay.effective(snapshot), schema };

  /** Local today. The board follows the day and not each tick, most of which change nothing. */
  const day = $derived.by(() => {
    void tick;
    return today();
  });
  /** The last board: what did not change is taken over from it. */
  let drawn = EMPTY;
  const board = $derived.by<Board>(() => {
    const s = source();
    drawn =
      s === null
        ? EMPTY
        : reuseBoard(
            drawn,
            buildBoard(s, view, day, overlay.writes, naming.at),
          );
    return drawn;
  });
  const words = $derived(storageOf(snapshot?.backend).words);
  const access = createFileAccess(services.files);
  const siteNudge = createSiteNudge(services.sites, () => snapshot);
  const notice = $derived(noticeOf(snapshot, siteNudge.value, access.asking));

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
    naming.prune();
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
    overlay.dropSettled();
    tick++;
  }

  /** After a failed write. A file error is published already, and a read could take its notice away unseen. */
  async function reloadAfter(e: TrackerErrorInfo): Promise<void> {
    if (!isShut(e)) return reload();
    overlay.dropSettled();
    tick++;
  }

  /** Failed writes nobody was waiting for: each is shown once, then acknowledged (board HLD §8.4). */
  function ackFailed() {
    // A failed detail change is shown and acknowledged by Settings (my-details HLD §7).
    const fresh = (snapshot?.failed ?? []).filter(
      (f) => f.type !== "detail" && !shown.has(f.id),
    );
    if (fresh.length === 0) return;
    for (const f of [...fresh].reverse()) {
      shown.add(f.id);
      toast(
        f.error.code === "Conflict" &&
          (f.type === "setStatus" || f.type === "undoStatus")
          ? words.movedConflict(f.company)
          : failedSaveText(f.company, f.error),
      );
    }
    rpc("tracker.ackFailed", { ids: fresh.map((f) => f.id) }).catch(() => {});
  }

  function onVisibility() {
    if (document.visibilityState === "hidden") {
      hiddenAt = clock.now();
      return;
    }
    const away = hiddenAt === null ? 0 : clock.now() - hiddenAt;
    hiddenAt = null;
    tick++; // `today` may have changed while the page was away
    // The page reads a watched storage each time it shows (excel LLD §11.1).
    if (away > HIDDEN_MS && !storageOf(snapshot?.backend).watched)
      void reload();
  }

  const edits = createEdits({
    rpc,
    rowOf,
    nextId: overlay.nextId,
    track: overlay.track,
    untrack: overlay.untrack,
    reload,
    reloadAfter,
    selected: () => selected,
    select: (key) => (selected = key),
    toast: (text) => void toast(text),
  });
  const moves = createMoves({
    rpc,
    rowOf,
    nextId: overlay.nextId,
    track: overlay.track,
    untrack: overlay.untrack,
    cancel: overlay.cancel,
    reload,
    reloadAfter,
    toasts,
    keyNow: edits.keyNow,
    words: () => words,
    snapshot: () =>
      snapshot === null ? null : { ...snapshot, pending: waiting() },
    schema: () => schema,
  });
  const naming = createNaming({
    snapshot: () => snapshot,
    schema: () => schema,
    rowOf,
    keyNow: edits.keyNow,
    move: moves.move,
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
      const s = source();
      return s === null || selected === null
        ? null
        : cardPlace(s, selected, day, overlay.writes);
    },
    /** Every row with the waiting writes applied (duplicate checks). */
    get rows(): TrackerRow[] {
      return overlay.rows();
    },
    /** Every change that is not saved yet, in order. */
    get waiting(): PendingWrite[] {
      return waiting();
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
      return snapshot;
    },
    /** The tracker's schema with the statuses of waiting changes: read statuses here, not from the snapshot. */
    get schema() {
      return schema;
    },
    /** Statuses the sheet uses but `schema` lacks. */
    get unlisted() {
      return unlisted(snapshot, schema);
    },
    /** Whether the board may change the tracker: cards move, fields are edited, jobs are added. */
    get writable() {
      return canWrite(snapshot);
    },
    /** The texts for this tracker's storage. */
    get words() {
      return words;
    },
    get loadError() {
      return loadError;
    },
    /** Local today; follows the day tick (board HLD §6). */
    get today() {
      return day;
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
    /** `category`: of a picked "add" row (any-status HLD §3.1). */
    move: (key: string, label: string, category?: string) =>
      moves.move(key, label, category),
    undo: moves.undo,
    /** The dropped card being named, with the typed text (any-status HLD §3.6). */
    get naming() {
      return naming.current;
    },
    startNaming: naming.start,
    nameText: naming.type,
    /** False: the name is not allowed and `strict` keeps the box open; otherwise naming has ended. */
    confirmNaming: naming.confirm,
    cancelNaming: naming.cancel,
    keyNow: edits.keyNow,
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
    /** Allow on the file notice; the question must be the click's first call. */
    async allowFile(): Promise<void> {
      const id = snapshot?.source?.id;
      if (id !== undefined && (await access.ask(id))) await reload(true);
    },
    ackFailed,
    allowSite: siteNudge.allow,
    siteNotHere: siteNudge.notHere,
  };
}

export type BoardController = ReturnType<typeof createBoard>;
