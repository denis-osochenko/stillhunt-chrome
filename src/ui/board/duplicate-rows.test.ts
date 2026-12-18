// @vitest-environment happy-dom
import { cleanup, screen, within } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { renderSection } from "../../../test/helpers/services";
import type { TrackerSnapshot } from "../../service/snapshot";
import { SEED_CATEGORIES } from "../../tracker/categories";
import { rowKey } from "../../tracker/keys";
import { SEED_LABELS } from "../../tracker/labels";
import { SEED_SETTINGS } from "../../tracker/settings";
import type { TrackerRow } from "../../tracker/types";
import Board from "./Board.svelte";

const NOW = new Date(2026, 11, 18, 14, 5).getTime();

function row(company: string, title: string, n: number): TrackerRow {
  return {
    ref: { key: rowKey(company, title), rowNumber: n },
    company,
    title,
    status: ["Saved"],
    updatedOn: "2026-12-16",
    extra: {},
  };
}

const snap = (rows: TrackerRow[]): TrackerSnapshot => ({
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
  mainTabId: 7,
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  location.hash = "";
  vi.stubGlobal("matchMedia", (q: string) => ({
    media: q,
    matches: q.includes("prefers-reduced-motion"),
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  await fakeBrowser.storage.local.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("duplicate rows", () => {
  it("a column with two Acme / Engineer rows renders both cards and the count 2", async () => {
    const s = snap([row("Acme", "Engineer", 2), row("Acme", "Engineer", 3)]);
    renderSection(
      Board as never,
      {},
      {
        rpc: (async () => s) as never,
        snapshots: { read: async () => s, subscribe: () => () => {} } as never,
      },
    );
    const col = await screen.findByRole("region", { name: "Saved" });
    expect(within(col).getAllByText("Acme")).toHaveLength(2);
    expect(col.querySelector("header .n")?.textContent).toBe("2");
    const notes = within(col).getAllByText("Duplicate row");
    expect(notes).toHaveLength(2);
    expect(notes[0]?.getAttribute("title")).toBe(
      "Two rows share this company and title. Edit one of them in the sheet.",
    );
  });
});
