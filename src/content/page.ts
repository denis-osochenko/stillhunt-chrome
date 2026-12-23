import type { PageHealth, SiteAdapter } from "@/sites/types";
import { PRODUCT_NAME } from "@/config";
import type { PageSnapshot, PageTones } from "@/tracker/page-view";
import { buildIndex, siteText } from "./classify";
import { FRESH_MINUTES } from "./time";
import { createMemory, decorate, undecorate } from "./decorate";
import { debounce, isOwnMutation, type MutationLike } from "./observe";
import { createButton, setButton, type ButtonState } from "./ui";

const DEBOUNCE_MS = 300;
const MAX_WAIT_MS = 1000;

export interface PageEnv {
  document: Document;
  adapter: SiteAdapter;
  MutationObserver: new (cb: (records: MutationLike[]) => void) => {
    observe(target: Node, opts: MutationObserverInit): void;
    disconnect(): void;
  };
  snapshot: () => Promise<PageSnapshot | null>;
  onSnapshot: (cb: (s: PageSnapshot) => void) => () => void;
  /** false on activation (cached is fine), true on a button click (fetch again). */
  load: (force: boolean) => Promise<PageSnapshot>;
  /** location.reload in production. */
  reload: () => void;
  openOptions: () => void;
  openBoard: () => void;
  reportHealth: (state: PageHealth) => void;
  formatTime: (ms: number) => string;
  debounceMs?: number;
  /** Date.now in production. */
  now?: () => number;
}

export interface PageHandle {
  run(): void;
  refresh(force?: boolean): Promise<void>;
  /** Remove everything the page added; idempotent. */
  dispose(): void;
  /** Extension was updated: stop working, keep decorations, offer a reload. */
  orphan(): void;
  ready: Promise<void>;
}

const errorMessage = (err: unknown): string =>
  err instanceof Error && err.message ? err.message : String(err);

/** True for the error Chrome throws once the extension that injected the script was updated or removed. */
export const isContextInvalidated = (err: unknown): boolean =>
  /context invalidated/i.test(errorMessage(err));

/**
 * Wire the extension into a page. Stays idle (no load, no button) until the adapter finds a
 * results list, because job sites navigate without a page load.
 */
export function startPage(env: PageEnv): PageHandle {
  const { document, adapter } = env;
  const site = siteText(adapter);
  const memory = createMemory();
  let activeList: Element | null = null; // the list the last successful run decorated
  let index = buildIndex([]);
  let snap: PageSnapshot | null = null;
  let freshMinutes = FRESH_MINUTES; // survives a failed refresh, like index
  let tones: PageTones = {};
  let newest = -Infinity; // highest non-null loadedAt applied so far
  let button: HTMLElement | null = null;
  let failure: string | null = null; // last refresh failure, until a snapshot arrives
  let health: PageHealth | null = null; // last state reported
  let badPasses = 0; // consecutive passes with candidates but no readable card
  let state: "live" | "orphaned" | "disposed" = "live";
  let warned = false;
  let unsubscribe: (() => void) | null = null;
  let unextend: (() => void) | undefined;

  const notConfigured = (): boolean => snap?.error?.code === "NotConfigured";
  // Sheets sign-in lapsed (for example after Sign out); only the options page can sign in again.
  const authExpired = (): boolean => snap?.error?.code === "AuthExpired";

  // Chrome withdrew access to the Excel file: the last good copy is used, and the board can ask for it (Excel PRD §7.1).
  const noFileAccess = (): boolean =>
    failure === null && snap?.error?.code === "FileAccess";
  // An Excel tracker this computer has never opened (Excel PRD §7.3).
  const fileNotHere = (): boolean => snap?.error?.code === "NoFile";

  function buttonState(): ButtonState {
    if (state === "orphaned")
      return {
        kind: "reload",
        label: "Reload page",
        description: `Reload page. ${PRODUCT_NAME} was updated. Click to reload this page.`,
      };
    let error =
      failure ?? (noFileAccess() ? null : (snap?.error?.message ?? null));
    // The reason is a whole sentence; the description adds its own full stop.
    if (failure === null && snap?.error?.code === "FileProblem")
      error = error?.replace(/\.$/, "") ?? null;
    if (failure === null && fileNotHere())
      return {
        kind: "setup",
        label: "Set up tracker",
        description:
          "Set up tracker. Your Excel file is not open on this computer. Click to open settings.",
      };
    if (failure === null && notConfigured())
      return {
        kind: "setup",
        label: "Set up tracker",
        description:
          "Set up tracker. No tracker is set up yet. Click to open settings.",
      };
    if (failure === null && authExpired())
      return {
        kind: "signin",
        label: "Sign in again",
        description:
          "Sign in again. Google sign-in expired. Click to open settings.",
      };
    if (error !== null)
      return {
        kind: "error",
        label: "Tracker error",
        description: `Tracker error: ${error}. Click to try again.`,
      };
    if (health === "layout-changed")
      return {
        kind: "layout",
        label: "Can't read this page",
        description: `Can't read this page. ${adapter.name} changed its page layout. Update ${PRODUCT_NAME}.`,
      };
    if (health === "unsupported-language")
      return {
        kind: "language",
        label: "English only",
        description: `English only. ${PRODUCT_NAME} reads ${adapter.name} in English only. Sorting and ${site.flagLabel("viewed")}/${site.flagLabel("applied")} marks are off.`,
      };
    if (!snap)
      return {
        kind: "loaded",
        label: "Tracker",
        description: "Loading the tracker.",
      };
    const n = snap.rows.length;
    if (noFileAccess()) {
      const from =
        snap.loadedAt === null
          ? ""
          : `Showing the copy from ${env.formatTime(snap.loadedAt)}. `;
      return {
        kind: "loaded",
        label: "Tracker",
        description: `${from}Open ${PRODUCT_NAME} to update it.`,
        announce: `loaded:${n}`,
      };
    }
    const at =
      snap.loadedAt === null ? "" : ` ${env.formatTime(snap.loadedAt)}`;
    return {
      kind: "loaded",
      label: "Tracker",
      description: `Tracker loaded${at}, ${n} ${n === 1 ? "row" : "rows"}. Click to reload.`,
      announce: `loaded:${n}`,
    };
  }

  function paintButton(): void {
    if (button) setButton(button, buttonState(), adapter.theme().dark);
  }

  function decorateNow(): boolean {
    const list = adapter.findResultsList(document);
    activeList = null;
    if (button) button.hidden = !list;
    if (!list) return false;
    paintButton(); // the page theme may have changed
    const now = env.now ? env.now() : Date.now();
    const english = adapter.languageSupported(document);
    const stats = decorate(
      adapter,
      list,
      index,
      memory,
      now,
      english,
      freshMinutes,
      tones,
    );
    activeList = list;
    let next: PageHealth;
    if (!english) {
      badPasses = 0;
      next = "unsupported-language";
    } else if (stats.cards === 0 && adapter.countCardCandidates(list) > 0) {
      badPasses++;
      // The first bad pass keeps the previous state: one pass may just be a half-rendered list.
      next = badPasses >= 2 ? "layout-changed" : (health ?? "ok");
    } else {
      badPasses = 0;
      next = "ok";
    }
    if (health !== next) {
      health = next;
      paintButton();
      env.reportHealth(next);
    }
    return true;
  }

  function applySnapshot(s: PageSnapshot): void {
    if (state !== "live") return;
    if (s.loadedAt !== null && s.loadedAt < newest) return;
    if (s.loadedAt !== null) newest = s.loadedAt;
    snap = s;
    freshMinutes = s.freshMinutes ?? FRESH_MINUTES;
    failure = null;
    index = buildIndex(s.rows);
    tones = s.tones ?? {};
    paintButton();
    guarded(decorateNow);
  }

  function showFailure(err: unknown): void {
    if (isContextInvalidated(err)) {
      orphan();
      return;
    }
    if (state !== "live") return;
    snap = null;
    failure = errorMessage(err);
    paintButton();
  }

  function guarded(fn: () => void): void {
    try {
      fn();
    } catch (err) {
      if (isContextInvalidated(err)) orphan();
      else if (!warned) {
        warned = true;
        console.warn("[page] run failed; will retry on the next change", err);
      }
    }
  }

  async function refresh(force = true): Promise<void> {
    if (state !== "live") return;
    try {
      applySnapshot(await env.load(force));
    } catch (err) {
      showFailure(err);
    }
  }

  async function activate(): Promise<void> {
    for (const stale of document.querySelectorAll(".sh-refresh"))
      stale.remove();
    const b = createButton(document);
    button = b;
    paintButton();
    b.addEventListener("click", () => {
      if (state === "orphaned") env.reload();
      else if (notConfigured() || authExpired() || fileNotHere())
        env.openOptions();
      else if (noFileAccess()) env.openBoard();
      else void refresh(true);
    });
    document.body.appendChild(b);
    decorateNow(); // sorting and freshness work before the tracker arrives
    unsubscribe = env.onSnapshot(applySnapshot);
    try {
      const cached = await env.snapshot();
      if (cached) applySnapshot(cached);
    } catch {
      /* the load below reports the failure */
    }
    await refresh(false);
  }

  let activating: Promise<void> | null = null;
  function run(): void {
    if (state !== "live") return;
    guarded(() => {
      if (button) decorateNow();
      else if (!activating && adapter.findResultsList(document)) {
        const p = activate();
        activating = p;
        p.catch((err: unknown) => {
          activating = null;
          button?.remove();
          button = null;
          unsubscribe?.();
          unsubscribe = null;
          if (!warned) {
            warned = true;
            console.warn("[page] activation failed; will retry", err);
          }
        });
      }
    });
  }

  const schedule = debounce(run, env.debounceMs ?? DEBOUNCE_MS, MAX_WAIT_MS);
  const observer = new env.MutationObserver((records) => {
    if (records.every(isOwnMutation)) return;
    if (activeList?.isConnected) {
      // Only changes inside the results list matter; a replaced list is found through its parent.
      const list = activeList;
      if (!records.some((r) => !isOwnMutation(r) && list.contains(r.target)))
        return;
    } else activeList = null;
    schedule();
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  });

  function stop(): void {
    // Each step may throw once the context is invalidated; none may skip the others.
    const unsub = unsubscribe;
    unsubscribe = null;
    const steps = [
      () => observer.disconnect(),
      () => schedule.cancel(),
      () => unsub?.(),
      () => unextend?.(),
    ];
    for (const step of steps) {
      try {
        step();
      } catch {
        /* nothing left to release */
      }
    }
  }

  function orphan(): void {
    if (state !== "live") return;
    state = "orphaned";
    stop();
    if (button) {
      button.hidden = false;
      paintButton();
    }
  }

  function dispose(): void {
    if (state === "disposed") return;
    state = "disposed";
    stop();
    button?.remove();
    button = null;
    undecorate(adapter, document);
  }

  guarded(() => {
    unextend = adapter.extendPage?.(document);
  });
  run();
  const ready = (activating ?? Promise.resolve()).catch(() => {});
  return { run, refresh, dispose, orphan, ready };
}
