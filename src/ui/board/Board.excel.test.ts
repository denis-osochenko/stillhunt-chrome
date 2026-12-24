// @vitest-environment happy-dom
/** excel LLD §12.5: the board over an Excel tracker. */
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { row, snap, stubWidth } from "@@/test/helpers/board";
import { fakeFileServices } from "@@/test/helpers/file-services";
import { renderSection } from "@@/test/helpers/services";
import { FakeFileHandle } from "@@/test/fakes/excel/handle";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { TrackerErrorInfo } from "@/errors";
import Board from "./Board.svelte";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const NAME = "Job tracker 2026-12.xlsx";
const ACCESS: TrackerErrorInfo = {
  code: "FileAccess",
  message: `Allow access to “${NAME}” to see the latest copy and make changes.`,
};
const PROBLEM: TrackerErrorInfo = {
  code: "FileProblem",
  message: `Can't use “${NAME}”: it was moved, renamed or deleted.`,
};

const excel = (over: Partial<TrackerSnapshot> = {}): TrackerSnapshot =>
  snap(
    [
      row("Acme", ["Saved"], 2, { formulas: ["Salary"] }),
      row("Globex", ["Applied"], 3),
    ],
    { backend: "excel", source: { id: "f1", name: NAME }, ...over },
  );

async function mount(
  s: TrackerSnapshot,
  handlers: Record<string, () => unknown> = {},
  onsetup = vi.fn(),
) {
  stubWidth(1600);
  const rpc = vi.fn(async (method: string) => handlers[method]?.() ?? s);
  const files = fakeFileServices();
  const handle = new FakeFileHandle(NAME);
  handle.permission = "prompt";
  await files.handles.put("f1", handle.asHandle());
  renderSection(
    Board as never,
    { onsetup },
    {
      rpc: rpc as never,
      files,
      snapshots: { read: async () => s, subscribe: () => () => {} },
    },
  );
  await screen.findByText("Acme");
  return { rpc, files, handle, onsetup };
}

/** The notice line; the toasts are a status region too. */
const notice = () => document.querySelector(".notice")?.textContent;

const called = (rpc: ReturnType<typeof vi.fn>, method: string) =>
  rpc.mock.calls.filter(([m]) => m === method).length;

describe("Board over an Excel file", () => {
  it("shows the file name as text, with the whole name as its tooltip", async () => {
    await mount(excel());
    expect(screen.getByTitle(NAME).textContent?.trim()).toBe(NAME);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByRole("button", { name: "Add job" })).toBeTruthy();
  });

  it("is read-only without access, and Allow asks before anything else", async () => {
    const { rpc, files } = await mount(excel({ error: ACCESS }));
    expect(screen.queryByRole("button", { name: "Add job" })).toBeNull();
    expect(
      screen.getByText("Acme").closest("article")?.getAttribute("draggable"),
    ).toBeNull();
    expect(notice()).toContain(ACCESS.message);
    await waitFor(() => expect(files.handles.map.size).toBe(1));
    await new Promise((r) => setTimeout(r, 0));
    void fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    // Still inside the click: nothing has been awaited.
    expect(files.ask).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/view-only/)).toBeNull();
    await waitFor(() => expect(called(rpc, "tracker.refresh")).toBe(1));
  });

  it("adds the advice while Chrome may be asking", async () => {
    const { files } = await mount(excel({ error: ACCESS }));
    vi.mocked(files.ask).mockReturnValue(new Promise(() => {}));
    await new Promise((r) => setTimeout(r, 0));
    await fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(notice()).toContain(
      "If Chrome offers “Allow on every visit”, choose it and Chrome won't ask again.",
    );
  });

  it("names a file problem with the copy's time and offers Set up again", async () => {
    const { onsetup, rpc } = await mount(excel({ error: PROBLEM }));
    expect(notice()).toContain(
      `${PROBLEM.message} Showing the copy from 14:05.`,
    );
    expect(screen.queryByRole("button", { name: "Add job" })).toBeNull();
    expect(screen.queryByText(/view-only/)).toBeNull();
    await fireEvent.click(screen.getByRole("link", { name: "Set up again" }));
    expect(onsetup).toHaveBeenCalledTimes(1);
    expect(called(rpc, "tracker.refresh")).toBe(0);
  });

  it("speaks of the file, never of a sheet", async () => {
    await mount(excel());
    await fireEvent.click(screen.getByRole("button", { name: /Acme/ }));
    const panel = await screen.findByRole("dialog", { name: "Job details" });
    expect(panel.textContent).toContain(
      "Formula in the file. Updates when the file is opened in Excel or Google Sheets.",
    );
    const menu = within(
      screen.getByText("Globex").closest("article") as HTMLElement,
    ).getByRole("button", { name: "Card menu" });
    await fireEvent.click(menu);
    // "Google Sheets" in the formula note is the program, not the tracker.
    expect(document.body.innerHTML).not.toMatch(/\bsheet\b|spreadsheet/i);
  });

  it.each([
    ["a file error", PROBLEM, PROBLEM.message, 0],
    [
      "a conflict",
      { code: "Conflict", message: "changed" } as TrackerErrorInfo,
      "Acme changed in the file. Showing its current status.",
      1,
    ],
  ])("puts the card back after %s", async (_, error, message, reloads) => {
    const { rpc } = await mount(excel(), {
      "tracker.setStatus": () => ({ status: "failed", error }),
    });
    await waitFor(() => expect(called(rpc, "tracker.load")).toBe(1));
    const acme = screen.getByText("Acme").closest("article") as HTMLElement;
    await fireEvent.click(
      within(acme).getByRole("button", { name: "Card menu" }),
    );
    await fireEvent.click(screen.getByRole("menuitem", { name: /Applied/ }));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(
      within(screen.getByRole("region", { name: "Saved" })).getByText("Acme"),
    ).toBeTruthy();
    await new Promise((r) => setTimeout(r, 0));
    expect(called(rpc, "tracker.load")).toBe(1 + reloads);
  });

  it("advises opening the card for a duplicate, with no sheet link", async () => {
    await mount(excel());
    await fireEvent.click(screen.getByRole("button", { name: "Add job" }));
    const company = await screen.findByLabelText("Company");
    await fireEvent.input(company, { target: { value: "Acme" } });
    expect(
      await screen.findByText(
        "Change the company or title to add a different role. To update this one, close this and open its card.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open sheet" })).toBeNull();
  });
});
