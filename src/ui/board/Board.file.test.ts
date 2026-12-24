// @vitest-environment happy-dom
// excel PRD §7 and §8 on the board.
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fakeFileServices } from "@@/test/fakes/excel/files";
import {
  card,
  columnRows,
  fileSnap,
  mountPanel,
  openAcme,
  panelRow,
  snap,
  stubWidth,
} from "@@/test/helpers/board";
import { renderSection } from "@@/test/helpers/services";
import type { Services } from "@/ui/shared/services";
import Board from "./Board.svelte";

beforeEach(() => void stubWidth(1400));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mount(s: TrackerSnapshot, over: Partial<Services> = {}) {
  let current = s;
  let push: (s: TrackerSnapshot) => void = () => {};
  const rpc = vi.fn(async (method: string) =>
    method === "tracker.load" || method === "tracker.refresh"
      ? current
      : { status: "done", result: {} },
  );
  const onsetup = vi.fn();
  renderSection(
    Board as never,
    { onsetup },
    {
      rpc: rpc as never,
      snapshots: {
        read: async () => current,
        subscribe: (cb) => {
          push = cb;
          return () => {};
        },
      },
      ...over,
    },
  );
  return {
    rpc,
    onsetup,
    push: (next: TrackerSnapshot) => push((current = next)),
  };
}

const refreshTip = () =>
  screen.getByRole("button", { name: "Refresh" }).getAttribute("data-tip");
const addButton = () => screen.queryByRole("button", { name: "Add job" });
const menu = async (company: string) => {
  await fireEvent.click(
    card(company).querySelector("[aria-haspopup]") as HTMLElement,
  );
  return screen.getByRole("menu").textContent ?? "";
};

describe("the board of a file", () => {
  it("shows the name as text, with the full name as its tooltip", async () => {
    mount(fileSnap(columnRows()));
    const name = await screen.findByTitle("Job tracker.xlsx");
    expect(name.textContent?.trim()).toBe("Job tracker.xlsx");
    expect(screen.queryByRole("link", { name: /Job tracker/ })).toBeNull();
    expect(refreshTip()).toBe("Reload from file");
  });

  it("offers no way to open the sheet from a card or the panel", async () => {
    mount(fileSnap(columnRows()));
    await screen.findByText("Acme");
    expect(await menu("Acme")).not.toContain("Open row in sheet");
    expect(screen.getByRole("menu").textContent).toContain("Open details");
    await openAcme();
    expect(screen.queryByRole("link", { name: /in sheet/ })).toBeNull();
  });

  it("still offers both for a Sheet", async () => {
    mount({ ...snap(columnRows()), mainTabId: 7 });
    expect(await screen.findByRole("link", { name: /My jobs/ })).toBeTruthy();
    expect(await menu("Acme")).toContain("Open row in sheet");
    expect(refreshTip()).toBe("Reload from sheet");
  });

  it("names the file where two rows are the same", async () => {
    mount(fileSnap([panelRow("Acme", [], 2), panelRow("Acme", [], 3)]));
    const marks = await screen.findAllByTitle(
      "Two rows share this company and title. Edit one of them here or in the file.",
    );
    expect(marks.length).toBeGreaterThan(0);
  });

  it("is read-only without access, until Allow", async () => {
    const files = fakeFileServices();
    const t = mount(fileSnap(columnRows(), "FileAccess"), { files });
    const text = await screen.findByText(
      /Allow access to “Job tracker.xlsx” to see the latest copy and make changes./,
    );
    expect(text.closest("[role=status]")).not.toBeNull();
    expect(addButton()).toBeNull();
    expect(card("Acme").getAttribute("draggable")).not.toBe("true");
    expect(files.preload).toHaveBeenCalledWith("f1");

    t.rpc.mockClear();
    await fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(files.request).toHaveBeenCalledWith("f1");
    await waitFor(() =>
      expect(t.rpc).toHaveBeenCalledWith("tracker.refresh", undefined),
    );
    t.push(fileSnap(columnRows()));
    await waitFor(() => expect(addButton()).not.toBeNull());
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
  });

  it("loads nothing when access is refused, and advises while Chrome asks", async () => {
    let answer: (v: boolean) => void = () => {};
    const files = fakeFileServices({
      request: () => new Promise<boolean>((r) => (answer = r)),
    });
    const t = mount(fileSnap(columnRows(), "FileAccess"), { files });
    await screen.findByRole("button", { name: "Allow" });
    t.rpc.mockClear();
    await fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    await screen.findByText(/Allow on every visit/);
    answer(false);
    await waitFor(() =>
      expect(screen.queryByText(/Allow on every visit/)).toBeNull(),
    );
    expect(t.rpc).not.toHaveBeenCalled();
  });

  it("says why a file can't be used and offers set-up again", async () => {
    const t = mount(fileSnap(columnRows(), "FileProblem"));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      "Can't use “Job tracker.xlsx”: it can't be changed. Showing the copy from 14:05.",
    );
    expect(addButton()).toBeNull();
    await openAcme();
    expect(screen.queryByRole("combobox", { name: "Status" })).toBeNull();
    await fireEvent.click(screen.getByRole("link", { name: "Set up again" }));
    expect(t.onsetup).toHaveBeenCalled();
  });

  it("does not load again after a save the file refused", async () => {
    const error = {
      code: "FileProblem" as const,
      message: "Can't use “Job tracker.xlsx”: another program is using it",
    };
    const panel = mountPanel(
      fileSnap([panelRow("Acme", ["Saved"], 2, { notes: "old" })]),
      { "tracker.updateCells": () => ({ status: "failed", error }) },
    );
    await openAcme();
    const loads = () =>
      panel.calls("tracker.load").length +
      panel.calls("tracker.refresh").length;
    const before = loads();
    const notes = screen.getByLabelText("Notes");
    await fireEvent.input(notes, { target: { value: "new" } });
    await fireEvent.blur(notes);
    await waitFor(() =>
      expect(panel.calls("tracker.updateCells")).toHaveLength(1),
    );
    await new Promise((r) => setTimeout(r, 0));
    expect(loads()).toBe(before);
  });
});
