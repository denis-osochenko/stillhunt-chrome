import fs from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { darkLinkedinAdapter, linkedinAdapter } from "@@/test/helpers/linkedin";
import { FIXTURE, loadFixture, parseHTML } from "@@/test/helpers/dom";
import { must } from "@@/test/helpers/must";
import type { TrackerRow } from "@/tracker/types";
import type { PageSnapshot } from "@/tracker/page-view";
import { startPage, type PageEnv } from "./page";
import { pillText, shadowOf } from "./ui";
import type { PageHealth } from "@/sites/types";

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
    reloads: 0,
    disconnects: 0,
    unsubs: 0,
    opened: 0,
    boards: 0,
    health: [] as PageHealth[],
    mutation: null as null | ((r: unknown[]) => void),
  };
  const env: PageEnv = {
    document,
    adapter: linkedinAdapter,
    MutationObserver: class {
      constructor(cb: (r: never[]) => void) {
        state.mutation = cb as (r: unknown[]) => void;
      }
      observe() {}
      disconnect() {
        state.disconnects++;
      }
    },
    snapshot: async () => state.current,
    onSnapshot: (cb) => {
      state.listeners.push(cb);
      return () => {
        state.unsubs++;
      };
    },
    load: async (force) => {
      state.loads.push(force);
      return state.current ?? snap([]);
    },
    reload: () => {
      state.reloads++;
    },
    openBoard: () => {
      state.boards++;
    },
    openOptions: () => {
      state.opened++;
    },
    reportHealth: (h) => {
      state.health.push(h);
    },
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

it("loads, decorates from the stored snapshot and labels the button", async () => {
  const { env, state, document } = setup(snap([altenRow("AI Tech Lead")]));
  await startPage(env).ready;
  expect(state.loads).toEqual([false]);
  expect(
    must(document.querySelector(ALTEN)).classList.contains("sh-dim-strong"),
  ).toBe(true);
  expect(label(document)).toContain("Tracker");
  expect(descr(document)).toBe("Tracker loaded 14:02, 1 row. Click to reload.");
  expect(must(btn(document)).textContent).toBe("");
  expect(must(btn(document)).classList.contains("sh-refresh-error")).toBe(
    false,
  );
  expect(state.health).toEqual(["ok"]);
});

it("a snapshot change re-decorates", async () => {
  const { env, emit, document } = setup(snap([]));
  await startPage(env).ready;
  expect(
    must(document.querySelector(ALTEN)).classList.contains("sh-dim-light"),
  ).toBe(false);
  emit(snap([altenRow("Other")]));
  expect(
    must(document.querySelector(ALTEN)).classList.contains("sh-dim-light"),
  ).toBe(true);
});

it("error snapshots mark the button and keep rows applied", async () => {
  const { env, document } = setup(
    snap([altenRow("Other")], {
      error: { code: "Offline", message: "No network" },
    }),
  );
  await startPage(env).ready;
  expect(must(btn(document)).classList.contains("sh-refresh-error")).toBe(true);
  expect(label(document)).toContain("Tracker error");
  expect(descr(document)).toBe(
    "Tracker error: No network. Click to try again.",
  );
  expect(
    must(document.querySelector(ALTEN)).classList.contains("sh-dim-light"),
  ).toBe(true);
});

it.each([
  ["NotConfigured", "no tracker", "Set up tracker"],
  ["AuthExpired", "Sign in again.", "Sign in again"],
])(
  "%s shows %p and a click opens options instead of refreshing",
  async (code, message, title) => {
    const { env, state, document } = setup(
      snap([], { error: { code, message } }),
    );
    await startPage(env).ready;
    expect(label(document)).toContain(title);
    expect(must(btn(document)).classList.contains("sh-refresh-error")).toBe(
      true,
    );
    must(btn(document)).click();
    await flush();
    expect(state.opened).toBe(1);
    expect(state.loads).toEqual([false]);
  },
);

it("a click without an error refreshes", async () => {
  const { env, state, document } = setup(snap([]));
  await startPage(env).ready;
  must(btn(document)).click();
  await flush();
  expect(state.loads).toEqual([false, true]);
  expect(state.opened).toBe(0);
});

it("a load failure leaves sorting working and shows an error", async () => {
  const { env, document } = setup(null);
  env.load = async () => {
    throw new Error("Network down");
  };
  await startPage(env).ready;
  expect(descr(document)).toBe(
    "Tracker error: Network down. Click to try again.",
  );
  expect(document.querySelector(".sh-container")).not.toBeNull();
});

it("an unrecognized list reports layout-changed once, after two passes", async () => {
  const document = parseHTML("<html><body><main></main></body></html>");
  const { env, state } = setup(null, document);
  env.adapter = {
    ...linkedinAdapter,
    findResultsList: () => document.querySelector("main"),
    findCards: () => [],
    countCardCandidates: () => 3,
  };
  must(document.querySelector("main")).innerHTML = "<div>something new</div>";
  const page = startPage(env);
  await page.ready;
  page.run();
  page.run();
  expect(state.health).toEqual(["ok", "layout-changed"]);
});

const stripped = () => {
  const html = fs
    .readFileSync(FIXTURE, "utf8")
    .replaceAll("job-card-component-ref-", "job-card-");
  return parseHTML(html);
};

it("the fixture with its componentkey values changed reports layout-changed after two passes", async () => {
  const document = stripped();
  const { env, state } = setup(snap([]), document);
  const page = startPage(env);
  await page.ready;
  expect(state.health).toEqual(["ok", "layout-changed"]);
  expect(must(btn(document)).classList.contains("sh-refresh-error")).toBe(true);
  expect(label(document)).toContain("Can't read this page");
  expect(descr(document)).toBe(
    `Can't read this page. LinkedIn changed its page layout. Update ${PRODUCT_NAME}.`,
  );
  page.run();
  page.run();
  expect(state.health).toEqual(["ok", "layout-changed"]);
});

it("a French page reports unsupported-language and still dims tracker matches", async () => {
  const document = loadFixture();
  document.documentElement.setAttribute("lang", "fr-FR");
  const { env, state } = setup(snap([altenRow("AI Tech Lead")]), document);
  await startPage(env).ready;
  expect(state.health).toEqual(["unsupported-language"]);
  expect(
    must(document.querySelector(ALTEN)).classList.contains("sh-dim-strong"),
  ).toBe(true);
  // sorting and LinkedIn-mark dimming/labels are off, as the button says
  const VIEWED = '[componentkey="job-card-component-ref-4491197298"]';
  const viewed = must(document.querySelector(VIEWED));
  expect(viewed.className).not.toMatch(/sh-dim/);
  expect(document.querySelector(".sh-fresh")).toBeNull();
  const pills = [...document.querySelectorAll(".sh-reason")];
  expect(pills).toHaveLength(1); // only the tracker match
  expect(
    [...document.querySelectorAll<HTMLElement>("[style]")].filter(
      (e) => e.style.order !== "",
    ),
  ).toHaveLength(0);
  expect(must(btn(document)).classList.contains("sh-refresh-error")).toBe(true);
  expect(label(document)).toContain("English only");
  expect(descr(document)).toBe(
    `English only. ${PRODUCT_NAME} reads LinkedIn in English only. Sorting and Viewed/Applied marks are off.`,
  );
});

it("the layout and language descriptions name the adapter's site", async () => {
  const other = {
    ...linkedinAdapter,
    name: "Indeed",
    flagLabels: { viewed: "Visited", applied: "Sent" },
  };
  const fr = loadFixture();
  fr.documentElement.setAttribute("lang", "fr-FR");
  const a = setup(snap([]), fr);
  a.env.adapter = other;
  await startPage(a.env).ready;
  expect(descr(fr)).toBe(
    `English only. ${PRODUCT_NAME} reads Indeed in English only. Sorting and Visited/Sent marks are off.`,
  );
  const document = stripped();
  const b = setup(snap([]), document);
  b.env.adapter = other;
  await startPage(b.env).ready;
  expect(descr(document)).toBe(
    `Can't read this page. Indeed changed its page layout. Update ${PRODUCT_NAME}.`,
  );
});

it("an empty results list stays ok", async () => {
  const document = parseHTML(
    '<html><body><div data-testid="lazy-column" componentkey="SearchResultsMainContent"><div>loading</div></div></body></html>',
  );
  const { env, state } = setup(snap([]), document);
  const page = startPage(env);
  await page.ready;
  page.run();
  page.run();
  expect(state.health).toEqual(["ok"]);
  expect(label(document)).toContain("Tracker");
});

it("a state is reported once, not on every pass", async () => {
  const { env, state } = setup(snap([altenRow("x")]));
  const page = startPage(env);
  await page.ready;
  page.run();
  page.run();
  page.refresh(false);
  await flush();
  expect(state.health).toEqual(["ok"]);
});

it("stays idle on pages without results, starts when the results list appears", async () => {
  const document = parseHTML('<html><body><main id="m"></main></body></html>');
  const { env, state } = setup(snap([]), document);
  await startPage(env).ready;
  expect(state.loads).toEqual([]);
  expect(btn(document)).toBeNull();

  const m = must(document.getElementById("m"));
  m.innerHTML = loadFixture().body.innerHTML;
  must(state.mutation)([
    { target: m, addedNodes: [m.firstElementChild], removedNodes: [] },
  ]);
  await flush();
  expect(state.loads).toEqual([false]);
  expect(btn(document)).not.toBeNull();
  expect(document.querySelector(".sh-container")).not.toBeNull();

  // Own mutations do not trigger another run or load.
  must(state.mutation)([
    { target: document.body, addedNodes: [btn(document)], removedNodes: [] },
  ]);
  await flush();
  expect(state.loads).toEqual([false]);
});

const orders = (d: Document) =>
  [...d.querySelectorAll<HTMLElement>("[style]")].filter(
    (e) => e.style.order !== "",
  );

it("dispose disconnects the observer and removes the button, pills, classes and order", async () => {
  const { env, state, document } = setup(snap([altenRow("AI Tech Lead")]));
  const page = startPage(env);
  await page.ready;
  expect(document.querySelector(".sh-reason")).not.toBeNull();
  expect(orders(document).length).toBeGreaterThan(0);
  page.dispose();
  page.dispose();
  expect(state.disconnects).toBe(1);
  expect(state.unsubs).toBe(1);
  expect(btn(document)).toBeNull();
  expect(document.querySelector(".sh-reason")).toBeNull();
  expect(document.querySelector(".sh-container")).toBeNull();
  expect(document.querySelector("[class*='sh-dim']")).toBeNull();
  expect(document.querySelector(".sh-fresh")).toBeNull();
  expect(orders(document)).toHaveLength(0);
  must(state.mutation)([{ target: document.body }]);
  await flush();
  expect(btn(document)).toBeNull();
});

it("orphan keeps decorations, stops observing and turns the button into a reload prompt", async () => {
  const { env, state, emit, document } = setup(
    snap([altenRow("AI Tech Lead")]),
  );
  const page = startPage(env);
  await page.ready;
  page.orphan();
  expect(state.disconnects).toBe(1);
  expect(state.unsubs).toBe(1);
  expect(document.querySelector(".sh-reason")).not.toBeNull();
  expect(label(document)).toContain("Reload page");
  expect(descr(document)).toBe(
    `Reload page. ${PRODUCT_NAME} was updated. Click to reload this page.`,
  );
  emit(snap([]));
  must(btn(document)).click();
  expect(state.reloads).toBe(1);
  expect(state.loads).toEqual([false]);
  expect(document.querySelector(".sh-reason")).not.toBeNull();
});

it("a rejected load that says the context is invalidated orphans the page", async () => {
  const { env, document } = setup(snap([]));
  env.load = async () => {
    throw new Error("Extension context invalidated.");
  };
  await startPage(env).ready;
  expect(label(document)).toContain("Reload page");
});

it("the button is hidden when the results list disappears and shown when it returns", async () => {
  const { env, state, document } = setup(snap([]));
  await startPage(env).ready;
  const list = must(env.adapter.findResultsList(document));
  const parent = must(list.parentElement);
  const next = list.nextSibling;
  list.remove();
  must(state.mutation)([{ target: parent }]);
  await flush();
  expect(must(btn(document)).hidden).toBe(true);
  parent.insertBefore(list, next);
  must(state.mutation)([{ target: parent }]);
  await flush();
  expect(must(btn(document)).hidden).toBe(false);
});

it("an older snapshot does not overwrite a newer one", async () => {
  const { env, emit, document } = setup(null);
  await startPage(env).ready;
  emit(snap([altenRow("Other")], { loadedAt: 20 }));
  expect(descr(document)).toBe("Tracker loaded 14:02, 1 row. Click to reload.");
  emit(snap([], { loadedAt: 10 }));
  expect(descr(document)).toBe("Tracker loaded 14:02, 1 row. Click to reload.");
  expect(
    must(document.querySelector(ALTEN)).classList.contains("sh-dim-light"),
  ).toBe(true);
  emit(snap([], { loadedAt: null }));
  expect(descr(document)).toBe("Tracker loaded, 0 rows. Click to reload.");
  emit(snap([], { loadedAt: 15 })); // still older than the watermark 20
  expect(descr(document)).toBe("Tracker loaded, 0 rows. Click to reload.");
  expect(
    must(document.querySelector(ALTEN)).classList.contains("sh-dim-light"),
  ).toBe(false);
});

it("refresh applies the load result without reading storage", async () => {
  const { env, state, document } = setup(snap([]));
  const page = startPage(env);
  await page.ready;
  const reads = vi.spyOn(env, "snapshot");
  env.load = async (force) => {
    state.loads.push(force);
    return snap([altenRow("Other")], { loadedAt: 5 });
  };
  await page.refresh();
  expect(reads).not.toHaveBeenCalled();
  expect(state.loads).toEqual([false, true]);
  expect(
    must(document.querySelector(ALTEN)).classList.contains("sh-dim-light"),
  ).toBe(true);
});

it("a throwing adapter does not break later runs", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const { env, state, document } = setup(snap([]));
    const real = env.adapter.findCards;
    let boom = true;
    env.adapter = {
      ...env.adapter,
      findCards: (root) => {
        if (boom) throw new Error("layout changed");
        return real(root);
      },
    };
    const page = startPage(env);
    await page.ready;
    page.run();
    expect(warn).toHaveBeenCalledTimes(1);
    boom = false;
    must(state.mutation)([{ target: document.body }]);
    await flush();
    expect(document.querySelector(".sh-reason, .sh-container")).not.toBeNull();
    expect(btn(document)).not.toBeNull();
  } finally {
    warn.mockRestore();
  }
});

it("activation removes a stale button from an earlier instance", async () => {
  const { env, document } = setup(snap([]));
  const old = document.createElement("button");
  old.className = "sh-refresh";
  document.body.appendChild(old);
  await startPage(env).ready;
  expect(document.querySelectorAll(".sh-refresh")).toHaveLength(1);
  expect(old.isConnected).toBe(false);
});

it("orphan still shows the reload prompt when unsubscribe throws", async () => {
  const { env, state, document } = setup(snap([]));
  env.onSnapshot = () => () => {
    throw new Error("Extension context invalidated.");
  };
  const page = startPage(env);
  await page.ready;
  page.orphan();
  expect(label(document)).toContain("Reload page");
  expect(state.disconnects).toBe(1);
  page.orphan();
});

it("dispose completes when the observer and unsubscribe throw", async () => {
  const { env, document } = setup(snap([altenRow("AI Tech Lead")]));
  env.onSnapshot = () => () => {
    throw new Error("Extension context invalidated.");
  };
  const Base = env.MutationObserver;
  env.MutationObserver = class extends Base {
    override disconnect() {
      throw new Error("boom");
    }
  };
  const page = startPage(env);
  await page.ready;
  page.dispose();
  expect(btn(document)).toBeNull();
  expect(document.querySelector(".sh-reason")).toBeNull();
});

it("a synchronous context error in a run orphans the page", async () => {
  const { env, document } = setup(snap([]));
  const page = startPage(env);
  await page.ready;
  const spy = vi.spyOn(env.adapter, "findCards").mockImplementation(() => {
    throw new Error("Extension context invalidated.");
  });
  try {
    page.run();
    expect(label(document)).toContain("Reload page");
  } finally {
    spy.mockRestore();
  }
});

it("dispose cancels a pending debounced run", async () => {
  const { env, state, document } = setup(snap([]));
  env.debounceMs = 20;
  const page = startPage(env);
  await page.ready;
  await flush();
  const idle = vi.getTimerCount();
  must(state.mutation)([
    { target: must(env.adapter.findResultsList(document)) },
  ]);
  expect(vi.getTimerCount()).toBe(idle + 1);
  page.dispose();
  expect(vi.getTimerCount()).toBe(idle);
});

it("a mutation in the list runs only after the debounce delay", async () => {
  const { env, state, document } = setup(snap([]));
  env.debounceMs = 20;
  await startPage(env).ready;
  const spy = vi.spyOn(env.adapter, "findResultsList");
  must(state.mutation)([
    { target: must(env.adapter.findResultsList(document)) },
  ]);
  spy.mockClear();
  await flush(19);
  expect(spy).not.toHaveBeenCalled();
  await flush(1);
  expect(spy).toHaveBeenCalled();
  spy.mockRestore();
});

it("mutations outside the active list do not schedule a run", async () => {
  const { env, state, document } = setup(snap([]));
  await startPage(env).ready;
  const spy = vi.spyOn(env.adapter, "findResultsList");
  must(state.mutation)([{ target: document.body }]);
  await flush();
  expect(spy).not.toHaveBeenCalled();
  must(state.mutation)([
    { target: must(env.adapter.findResultsList(document)) },
  ]);
  spy.mockClear();
  await flush();
  expect(spy).toHaveBeenCalled();
  spy.mockRestore();
});

it("a replaced results list is found again", async () => {
  const { env, state, document } = setup(snap([altenRow("Other")]));
  await startPage(env).ready;
  const old = must(env.adapter.findResultsList(document));
  const parent = must(old.parentElement);
  const fresh = old.cloneNode(true) as Element;
  old.replaceWith(fresh);
  must(state.mutation)([{ target: parent }]);
  await flush();
  expect(fresh.classList.contains("sh-container")).toBe(true);
  expect(fresh.querySelector(".sh-reason")).not.toBeNull();
  // later changes inside the new list schedule runs
  const spy = vi.spyOn(env.adapter, "findResultsList");
  must(state.mutation)([{ target: fresh }]);
  await flush();
  expect(spy).toHaveBeenCalled();
  spy.mockRestore();
});

it("a dark page themes the button and the list", async () => {
  const { env, document } = setup(snap([altenRow("Other")]));
  await startPage({ ...env, adapter: darkLinkedinAdapter }).ready;
  expect(must(btn(document)).getAttribute("data-sh-theme")).toBe("dark");
  expect(document.querySelector(".sh-container.sh-dark")).not.toBeNull();
});

it("the accessible name contains the visible label for every state (WCAG 2.5.3)", async () => {
  const seen = new Set<string>();
  for (const error of [
    undefined,
    { code: "NotConfigured", message: "no tracker" },
    { code: "AuthExpired", message: "expired" },
    { code: "Offline", message: "No network" },
  ]) {
    const { env, document } = setup(snap([altenRow("x")], { error }));
    await startPage(env).ready;
    expect(descr(document)).toContain(
      must(label(document)).replace("↻", "").trim(),
    );
    seen.add(must(label(document)));
  }
  const { env, document } = setup(snap([]));
  const page = startPage(env);
  await page.ready;
  page.orphan();
  expect(descr(document)).toContain("Reload page");
  expect(seen.size).toBe(4);
});

const freshOf = (d: Document, id: string) =>
  must(
    linkedinAdapter.mountPoints(
      must(d.querySelector(`[componentkey="job-card-component-ref-${id}"]`)),
      must(linkedinAdapter.findResultsList(d)),
    ),
  ).border.classList.contains("sh-fresh");

it("fresh window comes from the snapshot", async () => {
  const { env, document } = setup(snap([], { freshMinutes: 60 }));
  await startPage(env).ready;
  expect(freshOf(document, "4492011539")).toBe(false); // 120 min old
  expect(freshOf(document, "4492027424")).toBe(true); // 23 min old
});

it("the fresh window survives a failed refresh", async () => {
  const { env, document } = setup(snap([], { freshMinutes: 60 }));
  const page = startPage(env);
  await page.ready;
  env.load = async () => {
    throw new Error("Network down");
  };
  await page.refresh(true);
  page.run();
  expect(freshOf(document, "4492011539")).toBe(false);
  expect(freshOf(document, "4492027424")).toBe(true);
});

it("fresh window defaults to 12 h", async () => {
  const { env, document } = setup(snap([]));
  await startPage(env).ready;
  expect(document.querySelectorAll(".sh-fresh").length).toBe(11);
  expect(freshOf(document, "4492011539")).toBe(true); // 120 min old
});

it("the snapshot's tones tint the chip; absent tones leave it neutral", async () => {
  const tone = {
    light: { bg: "#d9f0e0", ink: "#1d5a31", dot: "#2f8f4e" },
    dark: { bg: "#1f3a29", ink: "#a8e6bd", dot: "#5fc27f" },
  };
  const bgOf = (d: Document): string => {
    const host = must(
      [...d.querySelectorAll(".sh-reason")].find((h) =>
        pillText(h).includes('"Other"'),
      ),
    );
    const chip = must(shadowOf(host)?.querySelector<HTMLElement>(".chip"));
    return chip.style.getPropertyValue("--tone-bg-light");
  };
  const tinted = setup(snap([altenRow("Other")], { tones: { applied: tone } }));
  await startPage(tinted.env).ready;
  expect(bgOf(tinted.document)).toBe("#d9f0e0");
  const plain = setup(snap([altenRow("Other")]));
  await startPage(plain.env).ready;
  expect(bgOf(plain.document)).toBe("");
});

it("the adapter's page extension runs once and is removed when the site is turned off", async () => {
  const { env } = setup(snap([]));
  const remove = vi.fn();
  const extendPage = vi.fn(() => remove);
  const page = startPage({ ...env, adapter: { ...env.adapter, extendPage } });
  await page.ready;
  page.run();
  expect(extendPage).toHaveBeenCalledExactlyOnceWith(env.document);
  expect(remove).not.toHaveBeenCalled();
  page.dispose();
  expect(remove).toHaveBeenCalledTimes(1);
});

it("a failing page extension does not stop the decorations", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { env, document } = setup(snap([altenRow("AI Tech Lead")]));
  const extendPage = () => {
    throw new Error("boom");
  };
  await startPage({ ...env, adapter: { ...env.adapter, extendPage } }).ready;
  expect(
    must(document.querySelector(ALTEN)).classList.contains("sh-dim-strong"),
  ).toBe(true);
  warn.mockRestore();
});

// excel PRD §7: the button's three states for a tracker file.
it("keeps the button normal without access and opens the board", async () => {
  const { env, state, document } = setup(
    snap([altenRow("Other")], {
      error: { code: "FileAccess", message: "No access to the tracker file" },
    }),
  );
  await startPage(env).ready;
  expect(label(document)).toContain("Tracker");
  expect(label(document)).not.toContain("error");
  expect(must(btn(document)).classList.contains("sh-refresh-error")).toBe(
    false,
  );
  expect(descr(document)).toBe(
    `Showing the copy from 14:02. Open ${PRODUCT_NAME} to update it.`,
  );
  // the last good copy is still in use
  expect(
    must(document.querySelector(ALTEN)).classList.contains("sh-dim-light"),
  ).toBe(true);
  must(btn(document)).click();
  await flush();
  expect(state.boards).toBe(1);
  expect(state.opened).toBe(0);
  expect(state.loads).toEqual([false]);
});

it("leaves the time out when there is no copy", async () => {
  const { env, document } = setup(
    snap([], {
      loadedAt: null,
      error: { code: "FileAccess", message: "No access" },
    }),
  );
  await startPage(env).ready;
  expect(descr(document)).toBe(`Open ${PRODUCT_NAME} to update it.`);
});

it("shows a file problem as a tracker error and tries again on a click", async () => {
  const { env, state, document } = setup(
    snap([], {
      error: { code: "FileProblem", message: "another program is using it" },
    }),
  );
  await startPage(env).ready;
  expect(descr(document)).toBe(
    "Tracker error: another program is using it. Click to try again.",
  );
  must(btn(document)).click();
  await flush();
  expect(state.loads).toEqual([false, true]);
  expect(state.boards).toBe(0);
});

it("treats a file on another computer as no tracker", async () => {
  const { env, state, document } = setup(
    snap([], { error: { code: "FileNotHere", message: "not here" } }),
  );
  await startPage(env).ready;
  expect(label(document)).toContain("Set up tracker");
  must(btn(document)).click();
  await flush();
  expect(state.opened).toBe(1);
});
