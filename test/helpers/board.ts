import { fireEvent, screen } from "@testing-library/svelte";
import { vi } from "vitest";
import type {
  PendingWrite,
  TrackerSnapshot,
} from "@/service/contract/snapshot";
import type { Services } from "@/ui/shared/services";
import { createBoard } from "@/ui/board/state/controller.svelte";
import { SEED_CATEGORIES } from "@/tracker/categories";
import { rowKey } from "@/tracker/keys";
import { SEED_LABELS } from "@/tracker/labels";
import { SEED_SETTINGS } from "@/tracker/settings";
import type { TrackerRow } from "@/tracker/types";
import Board from "@/ui/board/Board.svelte";
import { must } from "./must";
import { fakeSiteServices, renderSection } from "./services";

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

/** The four rows the board layout and status filter tests start from. */
export const boardRows = () => [
  row("Acme", ["Saved"], 2, { title: "Engineer", notes: "x" }),
  row("Globex", ["Applied"], 3),
  row("Old Co", ["Applied"], 4, { updatedOn: "2026-11-01" }),
  row("Done Inc", ["Rejected"], 5),
];

/** The column region by its accessible name. */
export const column = (name: string) => screen.getByRole("region", { name });

/** The eight rows the card menu and drag tests start from. */
export const columnRows = () => [
  row("Acme", ["Saved"], 2, { link: "https://acme.test/job" }),
  row("Globex", ["Applied"], 3, { link: "ftp://globex.test" }),
  row("Initech", ["Applied"], 4),
  row("Umbrella", ["Applied"], 5),
  row("Hooli", ["Rejected"], 6),
  row("Pied Piper", ["Rejected"], 7),
  row("Stark", ["Offer"], 8),
  row("Nameless", [], 9),
];

/** A fake DataTransfer; the spies are created per call. */
export const dt = () => ({
  setData: vi.fn(),
  setDragImage: vi.fn(),
  effectAllowed: "",
  dropEffect: "",
});

/** The card article element by company name. */
export const card = (name: string) =>
  screen.getByText(name).closest("article") as HTMLElement;

// ---- panel fixtures (panel/*.test.ts)

/** A row as the panel tests see it: keyed by title too, with dates set. */
export function panelRow(
  company: string,
  status: string[],
  n: number,
  over: Partial<TrackerRow> = {},
): TrackerRow {
  return row(company, status, n, {
    ref: { key: rowKey(company, over.title ?? ""), rowNumber: n },
    addedOn: "2026-11-30",
    updatedOn: "2026-12-16",
    ...over,
  });
}

/** The full-field Acme row the panel tests open. */
export const ACME = () =>
  panelRow("Acme", ["Saved"], 2, {
    title: "Engineer",
    link: "https://acme.test/job",
    salary: "100k",
    notes: "hello",
    extra: { Source: "Referral" },
  });

export type PanelHandlers = Record<string, (p: never) => unknown>;

/** Renders the Board over a snapshot; `handlers` answer rpc methods by name. */
export function mountPanel(s: TrackerSnapshot, handlers: PanelHandlers = {}) {
  let current = s;
  const calls: { method: string; params: unknown }[] = [];
  const rpc = vi.fn(async (method: string, params: unknown) => {
    calls.push({ method, params });
    const h = handlers[method];
    if (h) return h(params as never);
    if (method === "tracker.load" || method === "tracker.refresh")
      return current;
    if (method === "tracker.updateCells") return { status: "done", result: {} };
    return { status: "done", result: {} };
  });
  renderSection(
    Board as never,
    {},
    {
      rpc: rpc as never,
      snapshots: {
        read: async () => current,
        subscribe: () => () => {},
      } as never,
    },
  );
  return {
    calls: (m: string) =>
      calls.filter((c) => c.method === m).map((c) => c.params),
    set: (next: TrackerSnapshot) => (current = next),
  };
}

/** A window.matchMedia stand-in driven by one width; returns the width setter. */
export function stubWidth(initial: number, reduced = true) {
  let width = initial;
  const lists = new Set<{ q: string; fire: () => void }>();
  vi.stubGlobal("matchMedia", (q: string) => {
    const motion = q.includes("prefers-reduced-motion");
    const min = Number(/min-width:\s*(\d+)px/.exec(q)?.[1]);
    const fns = new Set<() => void>();
    const mql = {
      media: q,
      get matches() {
        return motion ? reduced : width >= min;
      },
      addEventListener: (_: string, f: () => void) => fns.add(f),
      removeEventListener: (_: string, f: () => void) => fns.delete(f),
    };
    lists.add({ q, fire: () => fns.forEach((f) => f()) });
    return mql;
  });
  return (w: number) => {
    width = w;
    lists.forEach((l) => l.fire());
  };
}

/** Opens the Acme card and returns the job-details dialog. */
export async function openAcme() {
  const card = must((await screen.findAllByText("Acme"))[0]?.closest("button"));
  await fireEvent.click(card);
  return await screen.findByRole("dialog", { name: "Job details" });
}

/** The labelled input of the open panel. */
export const panelField = (name: string | RegExp) =>
  screen.getByLabelText(name) as HTMLInputElement;
/** Accessible name of the pen that opens the date editor. */
export const PANEL_PEN = "Change updated date";
/** A tracker whose sheet has an Updated on column, so the date can be set. */
export const panelDated = (
  rows: TrackerRow[],
  over: Partial<TrackerSnapshot> = {},
) => {
  const s = tabSnap(rows, over);
  return { ...s, schema: { ...must(s.schema), columns: { "Updated on": 5 } } };
};
/** The date input of the panel's date editor. */
export const panelDateInput = () =>
  screen.getByLabelText("Updated") as HTMLInputElement;
/** The open job-details dialog, or null. */
export const panelDialog = () =>
  screen.queryByRole("dialog", { name: "Job details" });

// ---- controller fixtures (state/controller*.test.ts)

export const DAY = 86_400_000;
export const NOON = Date.UTC(2026, 11, 18, 12, 0);
export const GLOBEX = rowKey("Globex", "");

export const controllerRow = (
  company: string,
  status: string[],
  n: number,
  over: Partial<TrackerRow> = {},
): TrackerRow => row(company, status, n, { notes: "n", ...over });

export const controllerSnap = (
  rows: TrackerRow[],
  over: Partial<TrackerSnapshot> = {},
): TrackerSnapshot =>
  snap(rows, {
    backend: "google-sheets",
    source: { name: "Jobs", id: "s1" },
    loadedAt: NOON,
    ...over,
  });

export const controllerRows = () => [
  controllerRow("Acme", ["Saved"], 2),
  controllerRow("Globex", ["Applied"], 3),
];
export const done = (result: unknown = {}) => ({ status: "done", result });
export const failed = (
  code: string,
  message: string,
  current?: Record<string, string>,
) => ({
  status: "failed",
  error: { code, message, ...(current ? { current } : {}) },
});
export const queued = (id = "q1") => ({
  status: "queued",
  id,
  error: { code: "Offline", message: "offline" },
});
export const transition = (newCell: string, previousCell: string) => ({
  ref: { key: rowKey("Globex", ""), rowNumber: 2 },
  transition: {
    changed: true,
    newCell,
    updatedOn: "2026-12-18",
    undo: { kind: "restore", previousCell },
  },
});
export const pend = (
  over: Partial<PendingWrite> & { id: string },
): PendingWrite =>
  ({
    type: "setStatus",
    key: rowKey("Globex", ""),
    label: "Rejected",
    attempts: 0,
    ...over,
  }) as PendingWrite;

export const flush = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

export type ControllerHandler = (params: never) => unknown;

/**
 * A per-file controller harness: each call owns its registry, so nothing is
 * shared between test files. Call `destroyAll` in `afterEach`.
 */
export function createControllerSetup() {
  const made: Array<{ destroy(): void }> = [];

  function setup(
    opts: {
      server?: TrackerSnapshot;
      handlers?: Record<string, ControllerHandler>;
      now?: () => number;
    } = {},
  ) {
    const state = {
      server: opts.server ?? controllerSnap(controllerRows()),
      now: opts.now ?? (() => NOON),
    };
    let push: (s: TrackerSnapshot) => void = () => {};
    const handlers: Record<string, ControllerHandler> = {
      "tracker.load": () => state.server,
      "tracker.refresh": () => state.server,
      "tracker.ackFailed": () => undefined,
      ...opts.handlers,
    };
    const rpc = vi.fn(async (method: string, params: never) => {
      const h = handlers[method];
      if (!h) throw new Error(`unexpected rpc ${method}`);
      return h(params);
    });
    const services = {
      rpc,
      snapshots: {
        read: vi.fn(async () => state.server),
        subscribe: vi.fn((cb: (s: TrackerSnapshot) => void) => {
          push = cb;
          return () => {};
        }),
      },
      sites: fakeSiteServices(),
    } as unknown as Services;
    const ctl = createBoard(services, { now: () => state.now() });
    made.push(ctl);
    const calls = (m: string) =>
      rpc.mock.calls
        .filter((c) => c[0] === m)
        .map((c) => c[1] as never as Record<string, unknown>);
    const col = (id: string) =>
      ctl.board.columns.find((c) => c.id === id)?.cards.map((c) => c.company) ??
      [];
    return {
      ctl,
      state,
      rpc,
      handlers,
      push: (s: TrackerSnapshot) => push(s),
      calls,
      col,
    };
  }

  return {
    setup,
    destroyAll: () => {
      for (const c of made.splice(0)) c.destroy();
    },
  };
}

/** `snap` of an Excel tracker; with `code` the file state of that error. */
export function fileSnap(
  rows: TrackerRow[],
  code?: "FileAccess" | "FileProblem",
  over: Partial<TrackerSnapshot> = {},
): TrackerSnapshot {
  return tabSnap(rows, {
    backend: "excel-file",
    source: { name: "Job tracker.xlsx", id: "f1" },
    mainTabId: undefined,
    fileStamp: "1:1",
    ...(code
      ? {
          error: {
            code,
            message: "Can't use “Job tracker.xlsx”: it can't be changed",
          },
        }
      : {}),
    ...over,
  });
}
