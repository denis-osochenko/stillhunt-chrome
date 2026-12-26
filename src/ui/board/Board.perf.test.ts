// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { reduceMotion } from "@@/test/helpers/motion";
import { fakeServices, renderSection } from "@@/test/helpers/services";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { SEED_CATEGORIES } from "@/tracker/categories";
import { fold, rowKey } from "@/tracker/keys";
import { SEED_LABELS } from "@/tracker/labels";
import { SEED_SETTINGS } from "@/tracker/settings";
import type { TrackerRow } from "@/tracker/types";
import Board from "./Board.svelte";
import Column from "./columns/Column.svelte";
import { createBoard } from "./state/controller.svelte";
import { matches, searchText } from "./model/search";

const NOW = new Date(2026, 11, 18, 14, 5).getTime();
const LOADED = new Date(2026, 11, 18, 14, 5).getTime();

/** 100 ms budget plus CI margin (board HLD §13). */
const BUDGET_MS = 300;
// Minimum of 3 runs: scheduler noise under a parallel suite is not a regression.

const companyOf = (i: number): string =>
  i % 100 === 0 ? "Acme Corp" : `Co ${i}`;

function labelOf(i: number): string {
  const def = SEED_LABELS[i % SEED_LABELS.length];
  if (def === undefined) throw new Error("SEED_LABELS is empty");
  return def.label;
}

/** 2,000 rows spread over the seed categories and labels; Company/Title pairs unique. */
const ROWS: TrackerRow[] = Array.from({ length: 2_000 }, (_, i) => ({
  ref: { key: rowKey(companyOf(i), `Role ${i}`), rowNumber: i + 2 },
  company: companyOf(i),
  title: `Role ${i}`,
  status: [labelOf(i)],
  updatedOn: "2026-12-17",
  extra: {},
}));

function snap(rows: TrackerRow[]): TrackerSnapshot {
  return {
    details: [],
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
    loadedAt: LOADED,
    stale: false,
    pendingWrites: 0,
  };
}

/**
 * The fake RPC: `tracker.load` serves the server copy; `tracker.setStatus`
 * resolves as queued without delay and the server copy gains the pending
 * entry, so a move shows as soon as the next load lands.
 */
function fakeRpc() {
  const state = { s: snap(ROWS) };
  let queue = 0;
  return vi.fn(
    async (
      method: string,
      params: { ref: { key: string; rowNumber: number }; label: string },
    ) => {
      if (method === "tracker.load") return state.s;
      if (method === "tracker.setStatus") {
        const id = `q${++queue}`;
        state.s = {
          ...state.s,
          pending: [
            ...(state.s.pending ?? []),
            {
              id,
              type: "setStatus",
              key: params.ref.key,
              label: params.label,
              attempts: 0,
            },
          ],
        };
        return {
          status: "queued",
          id,
          error: { code: "Offline", message: "offline" },
        };
      }
      return undefined;
    },
  );
}

/** Controllers the test created (Board.svelte destroys its own on unmount). */
const made: Array<{ destroy(): void }> = [];

const column = (name: string) => screen.getByRole("region", { name });

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  location.hash = "";
  reduceMotion();
  await fakeBrowser.storage.local.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  for (const ctl of made) ctl.destroy();
  made.length = 0;
  vi.useRealTimers();
});

describe("board performance (2,000 rows)", () => {
  it("refilters the whole board on a search keystroke", async () => {
    renderSection(
      Board as never,
      {},
      {
        rpc: fakeRpc() as never,
        snapshots: {
          read: async () => null,
          subscribe: () => () => {},
        } as never,
      },
    );
    await screen.findByText("2000 jobs · 14:05", undefined, {
      timeout: 20_000,
    });
    const input = screen.getByLabelText("Search jobs");
    const times: number[] = [];
    for (const query of ["acme", "co 1", "role 2"]) {
      // The expected count comes from the same matcher the board runs.
      const shown = ROWS.filter((row) =>
        matches(searchText(row), query),
      ).length;
      const t0 = performance.now();
      await fireEvent.input(input, { target: { value: query } });
      await screen.findByText(`${shown} of 2000 jobs · 14:05`, undefined, {
        timeout: 20_000,
      });
      times.push(performance.now() - t0);
    }
    expect(Math.min(...times)).toBeLessThan(BUDGET_MS);
  }, 30_000);

  it("lands a queued move under the new column", async () => {
    const ctl = createBoard(fakeServices({ rpc: fakeRpc() as never }));
    made.push(ctl);
    await ctl.init();
    // Board.svelte keeps its controller private, so the view is the columns the
    // controller renders, kept in step the way the board keeps them in step.
    const rendered = ctl.board.columns.map((col) => ({
      id: col.id,
      view: render(Column, { props: { column: col, ctl, filtered: false } }),
    }));
    expect(document.querySelectorAll("article")).toHaveLength(2_000);
    const sync = async () => {
      const cols = ctl.board.columns;
      for (const r of rendered) {
        const col = cols.find((c) => c.id === r.id);
        if (col !== undefined)
          await r.view.rerender({ column: col, ctl, filtered: false });
      }
    };
    // One warm-up move: the first pass JIT-compiles the overlay and diff code
    // and costs 3x a steady-state move under CI load; the guard watches the
    // steady state (board HLD §13).
    await ctl.move(rowKey("Co 3", "Role 3"), "Applied");
    await sync();
    // Three different cards into a column they are not in yet. A target is a
    // label that is its own category, so the column is named after it; each
    // card's current label comes from ROWS, so the move is never a no-op.
    const named = SEED_LABELS.filter((l) => l.category === l.label).map(
      (l) => l.label,
    );
    const picked = [ROWS[1], ROWS[2], ROWS[4]].filter(
      (row): row is TrackerRow => row !== undefined,
    );
    const moves = picked.map((row) => {
      const current = row.status[row.status.length - 1] ?? "";
      const target = named.find((l) => fold(l) !== fold(current));
      if (target === undefined) throw new Error("no target label");
      return { row, target };
    });
    const times: number[] = [];
    for (const { row, target } of moves) {
      const t0 = performance.now();
      await ctl.move(row.ref.key, target);
      await sync();
      times.push(performance.now() - t0);
      expect(within(column(target)).getByText(row.company)).toBeTruthy();
    }
    expect(Math.min(...times)).toBeLessThan(BUDGET_MS);
  }, 30_000);
});
