import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { linkedinAdapter } from "@@/test/helpers/linkedin";
import { loadFixture, parseHTML } from "@@/test/helpers/dom";
import { must } from "@@/test/helpers/must";
import type { TrackerRow } from "@/tracker/types";
import type { PageSnapshot } from "@/tracker/page-view";
import { startPage, type PageEnv } from "./page";
import { shadowOf } from "./ui";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});
/** Advance the fake clock (default 0: runs zero-delay timers) and drain microtasks. */
const flush = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

const ALTEN = '[componentkey="job-card-component-ref-4492027424"]';
const altenRow = (title: string): TrackerRow => ({
  ref: { key: "k", rowNumber: 2 },
  company: "ALTEN",
  title,
  status: ["Applied"],
  addedOn: "2026-11-01",
  extra: {},
});
const snap = (
  rows: TrackerRow[],
  extra: Partial<PageSnapshot> = {},
): PageSnapshot => ({
  rows,
  loadedAt: 1,
  freshMinutes: 720,
  tones: {},
  ...extra,
});

function setup(
  initial: PageSnapshot | null,
  document: Document = loadFixture(),
) {
  const state = {
    current: initial,
    listeners: [] as ((s: PageSnapshot) => void)[],
    loads: [] as boolean[],
    opened: 0,
    boards: 0,
  };
  const env: PageEnv = {
    document,
    adapter: linkedinAdapter,
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    snapshot: async () => state.current,
    onSnapshot: (cb) => {
      state.listeners.push(cb);
      return () => {};
    },
    load: async (force) => {
      state.loads.push(force);
      return state.current ?? snap([]);
    },
    reload: () => {},
    openOptions: () => {
      state.opened++;
    },
    openBoard: () => {
      state.boards++;
    },
    reportHealth: () => {},
    formatTime: () => "14:02",
    debounceMs: 0,
  };
  const emit = (s: PageSnapshot) => {
    state.current = s;
    state.listeners.forEach((l) => l(s));
  };
  return { env, state, emit, document };
}
const btn = (d: Document) => d.querySelector<HTMLElement>(".sh-refresh");
const inner = (d: Document) =>
  must(shadowOf(must(btn(d)))?.querySelector("button"));
const descr = (d: Document) => inner(d).getAttribute("aria-label");
const label = (d: Document) => inner(d).textContent;

it("FileAccess keeps the loaded button, shows the stale copy and opens the board on click", async () => {
  const { env, state, document } = setup(
    snap([altenRow("AI Tech Lead")], {
      error: { code: "FileAccess", message: "access withdrawn" },
    }),
  );
  await startPage(env).ready;
  expect(label(document)).toContain("Tracker");
  expect(label(document)).not.toContain("Tracker error");
  expect(must(btn(document)).classList.contains("sh-refresh-error")).toBe(
    false,
  );
  expect(descr(document)).toBe(
    `Showing the copy from 14:02. Open ${PRODUCT_NAME} to update it.`,
  );
  // the rows of the last good snapshot stay applied
  expect(
    must(document.querySelector(ALTEN)).classList.contains("sh-dim-strong"),
  ).toBe(true);
  must(btn(document)).click();
  await flush();
  expect(state.boards).toBe(1);
  expect(state.opened).toBe(0);
  expect(state.loads).toEqual([false]);
});

it("FileAccess without a loadedAt tells the user to open the product", async () => {
  const { env, document } = setup(
    snap([altenRow("AI Tech Lead")], {
      loadedAt: null,
      error: { code: "FileAccess", message: "access withdrawn" },
    }),
  );
  await startPage(env).ready;
  expect(descr(document)).toBe(`Open ${PRODUCT_NAME} to read your tracker.`);
});

it("FileElsewhere shows the setup state and a click opens options", async () => {
  const { env, state, document } = setup(
    snap([], {
      loadedAt: null,
      error: { code: "FileElsewhere", message: "never opened here" },
    }),
  );
  await startPage(env).ready;
  expect(label(document)).toContain("Set up tracker");
  expect(descr(document)).toBe(
    "Set up tracker. Your tracker is an Excel file this computer has not opened yet. Click to open settings.",
  );
  must(btn(document)).click();
  await flush();
  expect(state.opened).toBe(1);
  expect(state.boards).toBe(0);
  expect(state.loads).toEqual([false]);
});

it("FileMissing keeps the error state and a click loads again", async () => {
  const { env, state, document } = setup(
    snap([altenRow("AI Tech Lead")], {
      error: {
        code: "FileMissing",
        message: "it was moved, renamed or deleted",
      },
    }),
  );
  await startPage(env).ready;
  expect(descr(document)).toBe(
    "Tracker error: it was moved, renamed or deleted. Click to try again.",
  );
  must(btn(document)).click();
  await flush();
  expect(state.loads).toEqual([false, true]);
  expect(state.boards).toBe(0);
  expect(state.opened).toBe(0);
});

it("a snapshot without error brings back the normal loaded description", async () => {
  const { env, emit, document } = setup(
    snap([altenRow("AI Tech Lead")], {
      error: { code: "FileAccess", message: "access withdrawn" },
    }),
  );
  await startPage(env).ready;
  expect(descr(document)).toBe(
    `Showing the copy from 14:02. Open ${PRODUCT_NAME} to update it.`,
  );
  emit(snap([altenRow("AI Tech Lead")]));
  expect(descr(document)).toBe("Tracker loaded 14:02, 1 row. Click to reload.");
});

it("the page's own states win over FileAccess, and a click still opens the board", async () => {
  const lost = snap([], {
    error: { code: "FileAccess", message: "access withdrawn" },
  });
  const french = loadFixture();
  french.documentElement.setAttribute("lang", "fr-FR");
  const changed = parseHTML(
    '<html lang="en"><body><main><div>something new</div></main></body></html>',
  );
  for (const [document, text] of [
    [french, "English only"],
    [changed, "Can't read this page"],
  ] as const) {
    const { env, state } = setup(lost, document);
    env.adapter = {
      ...linkedinAdapter,
      ...(document === changed
        ? {
            findResultsList: () => document.querySelector("main"),
            findCards: () => [],
            countCardCandidates: () => 3,
          }
        : {}),
    };
    const page = startPage(env);
    await page.ready;
    page.run();
    page.run();
    expect(label(document)).toContain(text);
    expect(descr(document)).toMatch(new RegExp(`^${text}\\.`));
    must(btn(document)).click();
    await flush();
    expect(state.boards).toBe(1);
    expect(state.loads).toEqual([false]);
  }
});
