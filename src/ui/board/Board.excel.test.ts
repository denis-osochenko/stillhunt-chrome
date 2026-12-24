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
import { boardRows, NOW, snap } from "@@/test/helpers/board";
import { reduceMotion } from "@@/test/helpers/motion";
import { fakeFiles, renderSection } from "@@/test/helpers/services";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import Board from "./Board.svelte";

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
  vi.useRealTimers();
});

const NAME = "Job tracker 2026-12.xlsx";
/** The last good copy of the Excel file: healthy rows, loaded at 14:05. */
const excelSnap = (over: Partial<TrackerSnapshot> = {}) =>
  snap(boardRows(), {
    backend: "excel-file",
    source: { name: NAME, id: "f1" },
    ...over,
  });

function mountExcel(
  s: TrackerSnapshot,
  props: Record<string, unknown> = {},
  services: Record<string, unknown> = {},
) {
  const rpc = vi.fn(async () => s);
  renderSection(Board as never, props, {
    rpc: rpc as never,
    snapshots: {
      read: async () => s,
      subscribe: () => () => {},
    } as never,
    ...services,
  });
  return rpc;
}

describe("the board on the Excel file (PRD §7.1, §7.2, §8.1)", () => {
  it("a file problem locks the board, names the reason and offers Set up again", async () => {
    const onSetUpAgain = vi.fn();
    mountExcel(
      excelSnap({
        error: {
          code: "NotFound",
          message: "gone",
          reason: "it was moved, renamed or deleted",
        },
      }),
      { onSetUpAgain },
    );
    // The toast queue is a role="status" region of its own: find the notice line by its text.
    const title = await screen.findByText(/Can't use/);
    const notice = title.closest(".notice") as HTMLElement;
    expect(notice.textContent).toContain(
      `Can't use “${NAME}”: it was moved, renamed or deleted. Showing the copy from 14:05.`,
    );
    const again = within(notice).getByRole("button", {
      name: "Set up again",
    });
    await fireEvent.click(again);
    expect(onSetUpAgain).toHaveBeenCalled();
    // Read-only from the last good copy: the rows show, the Add job button does not.
    expect(screen.getAllByRole("region").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Add job" })).toBeNull();
    const card = document.querySelector("article.card");
    expect(card?.getAttribute("draggable")).toBeNull();
  });

  it("the header shows the file's name plain, with no sheet link", async () => {
    mountExcel(excelSnap());
    await screen.findAllByText("Acme");
    const name = screen.getByText(NAME);
    expect(name).toBeTruthy();
    expect(screen.queryByRole("link", { name: new RegExp(NAME) })).toBeNull();
    // PRD §8: a name cut short keeps the full name as its tooltip.
    expect((name as HTMLElement).getAttribute("title")).toBe(NAME);
  });

  it("withdrawn access shows the Allow notice and asks for access in the click", async () => {
    const requestAccess = vi.fn(async () => true);
    const rpc = mountExcel(
      excelSnap({ error: { code: "NoFileAccess", message: "asked" } }),
      {},
      { files: fakeFiles({ requestAccess }) },
    );
    const title = await screen.findByText(/Allow access to/);
    const notice = title.closest(".notice") as HTMLElement;
    expect(notice.textContent).toContain(
      `Allow access to “${NAME}” to see the latest copy and make changes.`,
    );
    expect(notice.textContent).toContain("Chrome won't ask again.");
    await fireEvent.click(
      within(notice).getByRole("button", { name: "Allow" }),
    );
    await waitFor(() => expect(requestAccess).toHaveBeenCalledWith("f1"));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith("tracker.refresh", undefined),
    );
    expect(screen.queryByRole("button", { name: "Add job" })).toBeNull();
  });

  it("a healthy Excel file behaves like any writable tracker", async () => {
    mountExcel(excelSnap());
    await screen.findAllByText("Acme");
    expect(document.querySelector(".notice")).toBeNull();
    expect(screen.getByRole("button", { name: "Add job" })).toBeTruthy();
  });
});
