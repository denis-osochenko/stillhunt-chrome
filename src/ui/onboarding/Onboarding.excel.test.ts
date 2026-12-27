// @vitest-environment happy-dom
import { fireEvent, screen } from "@testing-library/svelte";
import { PRODUCT_NAME } from "@/config";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  click,
  setup,
  skipSites,
  snap,
  TRACKER_PREVIEW,
} from "@@/test/helpers/onboarding";
import { fakeFiles } from "@@/test/helpers/services";

afterEach(() => {
  document.title = "";
});

const PICKED = { fileId: "f1", name: "Jobs.xlsx" };
const excel = { type: "excel", id: "x1", name: "Jobs.xlsx" } as const;
const card = (name: RegExp) =>
  screen.getByRole("button", { name }) as HTMLButtonElement;

describe("storage choice step", () => {
  it("offers Excel first, recommended, then Google Sheets", () => {
    setup({ atStorage: true });
    expect(
      screen.getByRole("heading", { name: "Where should your tracker live?" }),
    ).toBeTruthy();
    const cards = screen.getAllByRole("button");
    expect(cards[0]).toBe(card(/^Excel file Recommended/));
    expect(cards[1]).toBe(card(/^Google Sheets$/));
    expect(screen.getByText("You can switch later in Settings.")).toBeTruthy();
    expect(screen.queryByText(/Your current tracker stays/)).toBeNull();
    expect(screen.queryByText(/every computer/)).toBeNull();
  });

  it("disables Excel where files cannot be opened and recommends Google Sheets", () => {
    setup({
      atStorage: true,
      files: fakeFiles({ supported: () => false }),
    });
    expect(card(/^Excel file$/).disabled).toBe(true);
    expect(
      screen.getByText(
        `This browser doesn't let ${PRODUCT_NAME} open files. Use Google Sheets, or Google Chrome.`,
      ),
    ).toBeTruthy();
    expect(card(/^Google Sheets Recommended/).disabled).toBe(false);
  });

  it("explains a switch when a tracker is connected", () => {
    setup({ atStorage: true, extra: { current: excel } });
    expect(
      screen.getByText(
        "Your current tracker stays where it is. To bring its jobs along, open a copy of it as an existing tracker.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText("How to move a Google Sheet to Excel"),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "In Google Sheets choose File > Download > Microsoft Excel (.xlsx), save it where you want to keep it, then open it here.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "This changes the tracker on every computer that uses this Chrome profile.",
      ),
    ).toBeTruthy();
  });
});

describe("Excel set-up screens", () => {
  it("creates a file through to the done step, with its name and notes and no link", async () => {
    const files = fakeFiles({ pickNew: vi.fn(async () => PICKED) });
    const rpc = vi.fn(async () => ({
      snapshot: snap({
        backend: "excel",
        source: { id: "f1", name: "Jobs.xlsx" },
      }),
      folderMoveFailed: false,
    }));
    setup({ atStorage: true, files, rpc });
    await click(/^Excel file/);
    expect(
      screen.getByText(/Don't edit this file in Excel while you use/),
    ).toBeTruthy();
    expect(screen.queryByText("Wrong Google account?")).toBeNull();
    await click(/^Create a new tracker/);
    const name = screen.getByLabelText("File name") as HTMLInputElement;
    expect(name.value).not.toContain(".xlsx");
    expect(screen.getByText("Tip: save it in a synced folder")).toBeTruthy();
    expect(screen.getByText(/Already have a tracker file\?/)).toBeTruthy();
    await fireEvent.input(name, { target: { value: "Jobs" } });
    await click("Choose where to save");
    expect(files.pickNew).toHaveBeenCalledWith("Jobs.xlsx");
    await skipSites();
    expect(screen.getByText("Jobs.xlsx")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Good to know" })).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("previews with Use this file, and shows the refused step", async () => {
    const files = fakeFiles({
      pickExisting: vi.fn(async () => PICKED),
      request: vi.fn(async () => false),
    });
    const rpc = vi.fn(async () => ({ ...TRACKER_PREVIEW, isTracker: false }));
    setup({ atStorage: true, files, rpc });
    await click(/^Excel file/);
    await click(/^Open an existing tracker/);
    await click("Use this file");
    expect((await screen.findByRole("alert")).textContent).toBe(
      `${PRODUCT_NAME} needs to change this file to keep your tracker.`,
    );
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pick another" })).toBeTruthy();
    await click("Back");
    expect(
      screen.getByRole("button", { name: /^Create a new tracker/ }),
    ).toBeTruthy();
  });

  it("names the file to open on another computer", () => {
    setup({
      atStorage: true,
      extra: { current: { ...excel, elsewhere: true } },
    });
    expect(screen.getByRole("status").textContent?.trim()).toMatch(
      /Your tracker is the Excel file “Jobs\.xlsx”\. Open it on this\s+computer\./,
    );
  });
});
