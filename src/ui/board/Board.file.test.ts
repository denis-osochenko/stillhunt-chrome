// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { rowKey } from "@/tracker/keys";
import {
  boardRows,
  card,
  mount,
  NOW,
  openAcme,
  PANEL_PEN,
  panelDateInput,
  panelDated,
  panelRow,
  row,
  snap,
  stubWidth,
} from "@@/test/helpers/board";
import { reduceMotion } from "@@/test/helpers/motion";
import { fakeFileServices, renderSection } from "@@/test/helpers/services";
import Board from "./Board.svelte";

const FILE = "Job tracker 2026-12.xlsx";
const MINUTES_2 = 2 * 60_000;

/** An Excel tracker loaded at NOW. */
const fileSnap = (
  rows = boardRows(),
  over: Partial<TrackerSnapshot> = {},
): TrackerSnapshot =>
  snap(rows, {
    backend: "excel-file",
    source: { name: FILE, id: "f1" },
    ...over,
  });

/** Access withdrawn: read-only, the last good copy from 14:03. */
const withdrawn = () =>
  fileSnap(boardRows(), {
    readOnly: true,
    stale: true,
    loadedAt: NOW - MINUTES_2,
    error: { code: "FileAccess", message: "x" },
  });

/** A file problem: read-only, the last good copy from 14:03. */
const problem = () =>
  fileSnap(boardRows(), {
    readOnly: true,
    stale: true,
    loadedAt: NOW - MINUTES_2,
    error: { code: "FileMissing", message: "it was moved, renamed or deleted" },
  });

type Handler = (params: unknown) => unknown;

/** Renders the Board over a file tracker; `set` changes what the next read returns. */
function mountFile(
  s: TrackerSnapshot,
  over: { onsetup?: () => void; handlers?: Record<string, Handler> } = {},
) {
  let current = s;
  const log: string[] = [];
  const rpc = vi.fn(async (method: string, params: unknown) => {
    log.push(method);
    if (method === "tracker.load" || method === "tracker.refresh")
      return current;
    const h = over.handlers?.[method];
    if (h) return h(params);
    return { status: "done", result: {} };
  });
  const files = fakeFileServices({
    request: vi.fn(async () => {
      log.push("request");
      return true;
    }),
  });
  renderSection(
    Board as never,
    { onsetup: over.onsetup },
    {
      rpc: rpc as never,
      snapshots: {
        read: async () => current,
        subscribe: () => () => {},
      } as never,
      files,
    },
  );
  return { rpc, files, log, set: (next: TrackerSnapshot) => (current = next) };
}

const notice = async (text: RegExp) =>
  (await screen.findByText(text)).closest(".notice") as HTMLElement;

const noSheetLinks = () =>
  expect(document.querySelectorAll('a[href*="docs.google"]')).toHaveLength(0);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  location.hash = "";
  reduceMotion();
  stubWidth(1280);
  await fakeBrowser.storage.local.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the header of an Excel tracker (PRD §8)", () => {
  it("shows the file name as plain text, the full name as title, and no link", async () => {
    mountFile(fileSnap());
    const name = await screen.findByTitle(FILE);
    expect(name.tagName).toBe("SPAN");
    expect(name.textContent?.trim()).toBe(FILE);
    expect(name.closest("a")).toBeNull();
    noSheetLinks();
  });

  it("a Google Sheets tracker keeps its link", async () => {
    mount(snap(boardRows()));
    const link = await screen.findByRole("link", { name: /My jobs/ });
    expect(link.getAttribute("href")).toContain("docs.google.com");
  });

  it("shows no sheet link in the panel or on the page", async () => {
    mountFile(fileSnap());
    await openAcme();
    noSheetLinks();
    expect(screen.queryByRole("button", { name: /Open row in/ })).toBeNull();
  });

  it("the refresh tooltip says Reload from file", async () => {
    mountFile(fileSnap());
    await screen.findByText("Acme");
    const refresh = screen.getByRole("button", { name: "Refresh" });
    expect(refresh.getAttribute("data-tip")).toBe("Reload from file");
  });

  it("a duplicate card's tooltip says here or in the file", async () => {
    const dup = (n: number) =>
      row("Acme", ["Saved"], n, {
        title: "Engineer",
        ref: { key: rowKey("Acme", "Engineer"), rowNumber: n },
      });
    mountFile(fileSnap([dup(2), dup(3)]));
    await screen.findAllByText("Duplicate row");
    expect(document.querySelector(".dup")?.getAttribute("title")).toBe(
      "Two rows share this company and title. Edit one of them here or in the file.",
    );
  });
});

describe("notices of an Excel tracker (PRD §7.1, §7.2)", () => {
  it("withdrawn access shows the access notice, and Allow asks first, then re-reads", async () => {
    const t = mountFile(withdrawn());
    const line = await notice(/Allow access to/);
    expect(line.textContent).toContain(
      `Allow access to “${FILE}” to see the latest copy and make changes.`,
    );
    await fireEvent.click(within(line).getByRole("button", { name: "Allow" }));
    await waitFor(() => expect(t.log).toContain("tracker.refresh"));
    expect(t.files.request).toHaveBeenCalledWith("f1", expect.any(Function));
    expect(t.log.indexOf("request")).toBeLessThan(
      t.log.indexOf("tracker.refresh"),
    );
  });

  it("a file problem shows its notice with the copy time, and Set up again calls onsetup", async () => {
    const onsetup = vi.fn();
    mountFile(problem(), { onsetup });
    const line = await notice(/Can't use/);
    expect(line.querySelector("span")?.textContent).toBe(
      `Can't use “${FILE}”: it was moved, renamed or deleted. Showing the copy from 14:03.`,
    );
    await fireEvent.click(
      within(line).getByRole("button", { name: "Set up again" }),
    );
    expect(onsetup).toHaveBeenCalledTimes(1);
  });
});

describe("read-only while access or a problem is in the way (PRD §7.2, §8.1)", () => {
  it.each([
    ["withdrawn access", withdrawn],
    ["a file problem", problem],
  ])(
    "%s: no Add job, no drag, no status change in the menu",
    async (_, make) => {
      mountFile(make());
      await screen.findByText("Acme");
      expect(screen.queryByRole("button", { name: "Add job" })).toBeNull();
      expect(card("Acme").getAttribute("draggable")).toBeNull();
      await fireEvent.click(
        within(card("Acme")).getByRole("button", { name: "Card menu" }),
      );
      const menu = await screen.findByRole("menu", { name: "Card menu" });
      expect(
        within(menu).getByRole("menuitem", { name: "Open details" }),
      ).toBeTruthy();
      expect(
        within(menu).queryByRole("menuitem", { name: "All statuses" }),
      ).toBeNull();
      expect(
        within(menu).queryByRole("menuitem", { name: /Open row in/ }),
      ).toBeNull();
    },
  );

  it("the card panel shows values only: no inputs, no date pencil, no sheet link", async () => {
    mountFile(withdrawn());
    const dialog = await openAcme();
    expect(dialog.querySelectorAll("input, textarea, select")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: PANEL_PEN })).toBeNull();
    expect(screen.queryByRole("button", { name: /Open row in/ })).toBeNull();
    noSheetLinks();
  });

  it("an Add job dialog open when access is withdrawn closes", async () => {
    // The withdrawn copy keeps the time of the last good read, so the page takes it as newer or equal.
    const t = mountFile(fileSnap(boardRows(), { loadedAt: NOW - MINUTES_2 }));
    await fireEvent.click(
      await screen.findByRole("button", { name: "Add job" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(dialog.hasAttribute("open")).toBe(true);
    t.set(withdrawn());
    await fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(dialog.hasAttribute("open")).toBe(false));
  });

  it("a clean read makes the board editable again", async () => {
    const t = mountFile(withdrawn());
    await notice(/Allow access to/);
    t.set(fileSnap());
    await fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await screen.findByRole("button", { name: "Add job" });
    expect(card("Acme").getAttribute("draggable")).toBe("true");
    expect(screen.queryByText(/Allow access to/)).toBeNull();
  });
});

describe("panel notes of an Excel tracker (PRD §8.2)", () => {
  const rows = () => [
    panelRow("Acme", ["Saved"], 2, {
      title: "Engineer",
      notes: "x",
      formulas: ["Notes"],
      typed: ["Source"],
      extra: { Source: "5" },
    }),
  ];

  it("a formula and a typed cell say file, and the formula note names Excel and Sheets", async () => {
    mountFile(fileSnap(rows()));
    await openAcme();
    expect(
      screen.getByText(
        "Formula in the file. Updates when the file is opened in Excel or Google Sheets.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Number or date in the file")).toBeTruthy();
  });

  it("a conflict on Updated on says Changed in the file.", async () => {
    mountFile(
      panelDated([panelRow("Acme", ["Saved"], 2)], {
        backend: "excel-file",
        source: { name: FILE, id: "f1" },
      }),
      {
        handlers: {
          "tracker.updateCells": () => ({
            status: "failed",
            error: { code: "Conflict", message: "x", current: {} },
          }),
        },
      },
    );
    await openAcme();
    await fireEvent.click(screen.getByRole("button", { name: PANEL_PEN }));
    await fireEvent.input(panelDateInput(), {
      target: { value: "2026-12-01" },
    });
    await fireEvent.keyDown(panelDateInput(), { key: "Enter" });
    await screen.findByText("Changed in the file.");
  });
});
