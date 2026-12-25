// @vitest-environment happy-dom
import { fireEvent, screen, within } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";
import { trackerTitle } from "@/tracker/title";
import { fakeFileServices } from "@@/test/helpers/services";
import {
  click,
  setup,
  setupGoogle,
  skipSites,
  snap,
  TRACKER_PREVIEW,
} from "@@/test/helpers/onboarding";

afterEach(() => {
  document.title = "";
});

const picked = { fileId: "f1", name: "Old.xlsx" };

describe("storage step", () => {
  it("is the first step, with the two cards and their order", () => {
    setup();
    expect(
      screen.getByRole("heading", { name: "Where should your tracker live?" }),
    ).toBeTruthy();
    const excel = screen.getByRole("button", { name: /^Excel file/ });
    const google = screen.getByRole("button", { name: /^Google Sheets/ });
    expect(excel.textContent).toContain("Recommended");
    expect(google.textContent).not.toContain("Recommended");
    expect(excel.hasAttribute("disabled")).toBe(false);
    expect(
      screen.getByText(
        "Either way it's yours: a normal spreadsheet you can open, edit and keep.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("You can switch later in Settings.")).toBeTruthy();
  });

  it("with no file pickers, the Excel card is disabled and Google Sheets has the tag", () => {
    setup({ files: fakeFileServices({ available: () => false }) });
    const excel = screen.getByRole("button", { name: /^Excel file/ });
    const google = screen.getByRole("button", { name: /^Google Sheets/ });
    expect(excel.hasAttribute("disabled")).toBe(true);
    expect(textOf(excel)).toContain(
      `This browser doesn't let ${PRODUCT_NAME} open files. Use Google Sheets, or Google Chrome.`,
    );
    expect(google.textContent).toContain("Recommended");
    expect(excel.textContent).not.toContain("Recommended");
  });

  it("when switching, says the tracker stays and offers the move note", async () => {
    setup({ extra: { switching: true, onCancel: vi.fn() } });
    expect(
      screen.getByText(
        "Your current tracker stays where it is. To bring its jobs along, open a copy of it as an existing tracker.",
      ),
    ).toBeTruthy();
    const details = screen.getByText("How to move a Google Sheet to Excel");
    expect(details.tagName).toBe("SUMMARY");
    expect(
      screen.getByText(
        "In Google Sheets choose File > Download > Microsoft Excel (.xlsx), save it where you want to keep it, then open it here.",
      ),
    ).toBeTruthy();
  });

  it("is not switching by default: no move note", () => {
    setup();
    expect(screen.queryByText(/stays where it is/)).toBeNull();
    expect(
      screen.queryByText("How to move a Google Sheet to Excel"),
    ).toBeNull();
  });

  it("the Excel card goes to the choice with no Google call", async () => {
    const { getToken, signOut } = setup();
    await click(/^Excel file/);
    expect(
      await screen.findByText(
        "Start a new tracker or use one you already have?",
      ),
    ).toBeTruthy();
    expect(getToken).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /Sign in/ })).toBeNull();
  });

  it("the Google card runs the silent check and reaches the choice", async () => {
    const { getToken } = setupGoogle({
      getToken: vi.fn(async () => "cached"),
    });
    expect(
      await screen.findByText(
        "Start a new tracker or use one you already have?",
      ),
    ).toBeTruthy();
    expect(getToken).toHaveBeenCalledWith(false);
  });
});

describe("choice step for an Excel file", () => {
  it("has the Excel texts, the warning and no Google account link", async () => {
    setup();
    await click(/^Excel file/);
    await screen.findByText("Start a new tracker or use one you already have?");
    expect(
      screen.getByText(
        "A new Excel file, set up and ready. Name and place come next.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText("Pick an Excel file you already use."),
    ).toBeTruthy();
    expect(
      screen
        .getByText(
          `Don't edit this file in Excel while you use ${PRODUCT_NAME}. Changes made in both at the same time can be lost.`,
        )
        .closest("strong"),
    ).toBeTruthy();
    expect(screen.queryByText("Wrong Google account?")).toBeNull();
    expect(screen.queryByText(/This changes the tracker/)).toBeNull();
    expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
  });

  it("when switching, says the change reaches every computer", async () => {
    setup({ extra: { switching: true } });
    await click(/^Excel file/);
    await screen.findByText("Start a new tracker or use one you already have?");
    expect(
      screen.getByText(
        "This changes the tracker on every computer that uses this Chrome profile.",
      ),
    ).toBeTruthy();
  });

  it("back returns to the storage choice", async () => {
    setup();
    await click(/^Excel file/);
    await click("Back");
    expect(
      await screen.findByRole("heading", {
        name: "Where should your tracker live?",
      }),
    ).toBeTruthy();
  });

  it("with elsewhere, starts at the choice and names the file", async () => {
    setup({ extra: { elsewhere: "Job tracker.xlsx" } });
    expect(
      await screen.findByText(
        "Your tracker is the Excel file “Job tracker.xlsx”. Open it on this computer.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Excel file/ })).toBeNull();
  });
});

describe("new Excel tracker form", () => {
  async function openForm(over = {}) {
    const s = setup(over);
    await click(/^Excel file/);
    await click("Create a new tracker");
    return s;
  }

  it("has the status mode, the file name and the tip", async () => {
    await openForm();
    expect(screen.getByRole("heading", { name: "New tracker" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: /Status history/ })).toBeTruthy();
    expect(
      screen.getByRole("radio", { name: /One status per job/ }),
    ).toBeTruthy();
    const name = screen.getByLabelText("File name") as HTMLInputElement;
    expect(name.value).toBe(trackerTitle(new Date()));
    expect(screen.getByText(".xlsx")).toBeTruthy();
    expect(screen.getByText("Tip: save it in a synced folder")).toBeTruthy();
    const note = screen.getByText(
      (_, el) =>
        el?.tagName === "P" &&
        textOf(el) ===
          "Already have a tracker file? Go Back and open it; saving over it erases it.",
    );
    expect(note.querySelector("strong")?.textContent).toBe("Back");
  });

  it("the save dialog gets the name and the chosen mode; the tracker is created", async () => {
    const files = fakeFileServices({
      pickSave: vi.fn(async () => ({ fileId: "f9", name: "Mine.xlsx" })),
    });
    const { rpc, signOut } = await openForm({
      files,
      rpc: vi.fn(async (method: string) =>
        method === "tracker.create"
          ? {
              snapshot: snap({
                backend: "excel-file",
                source: { name: "Mine.xlsx", id: "f9" },
              }),
              folderMoveFailed: false,
            }
          : snap(),
      ),
    });
    fireName("Mine");
    fireEvent.click(screen.getByRole("radio", { name: /One status per job/ }));
    await click("Choose where to save");
    expect(files.pickSave).toHaveBeenCalledWith("Mine");
    expect(rpc).toHaveBeenCalledWith("tracker.create", {
      type: "excel-file",
      statusMode: "single",
      fileId: "f9",
    });
    expect(signOut).not.toHaveBeenCalled();
    await skipSites();
    expect(screen.getByText("Tracker:").textContent).toContain("Mine.xlsx");
  });

  it("a closed save dialog keeps the form", async () => {
    const { rpc } = await openForm();
    await click("Choose where to save");
    expect(screen.getByLabelText("File name")).toBeTruthy();
    expect(rpc).not.toHaveBeenCalledWith("tracker.create", expect.anything());
  });

  it("a blank name disables the save button", async () => {
    await openForm();
    fireName("   ");
    expect(
      (
        screen.getByRole("button", {
          name: "Choose where to save",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });
});

describe("open an existing Excel file", () => {
  async function openChoice(over = {}) {
    const s = setup(over);
    await click(/^Excel file/);
    return s;
  }

  it("a refused permission shows the access text with Try again and Pick another", async () => {
    const files = fakeFileServices({
      pickOpen: vi.fn(async () => picked),
      request: vi.fn(async () => false),
    });
    await openChoice({ files });
    await click("Open an existing tracker");
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(
      `${PRODUCT_NAME} needs to change this file to keep your tracker.`,
    );
    expect(
      screen.getByRole("heading", { name: "Can't use this file" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pick another" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
  });

  it("Try again asks Chrome again for the same file", async () => {
    const files = fakeFileServices({
      pickOpen: vi.fn(async () => picked),
      request: vi.fn(async () => false),
    });
    await openChoice({ files });
    await click("Open an existing tracker");
    await click("Try again");
    await screen.findByRole("alert");
    expect(files.request).toHaveBeenCalledTimes(2);
    expect(files.request).toHaveBeenLastCalledWith("f1");
  });

  it("a password-protected file shows the PRD text with Pick another and Back", async () => {
    const files = fakeFileServices({ pickOpen: vi.fn(async () => picked) });
    await openChoice({
      files,
      rpc: vi.fn(async (method: string) => {
        if (method === "tracker.inspect")
          throw new TrackerError("FileProtected", "it has a password");
        return snap();
      }),
    });
    await click("Open an existing tracker");
    expect((await screen.findByRole("alert")).textContent).toBe(
      `“Old.xlsx” has a password, so ${PRODUCT_NAME} can't read it. Remove the password in Excel, or pick another file.`,
    );
    expect(screen.getByRole("button", { name: "Pick another" })).toBeTruthy();
    await click("Back");
    expect(
      await screen.findByText(
        "Start a new tracker or use one you already have?",
      ),
    ).toBeTruthy();
  });

  it("a file that is not a tracker shows the confirm step with Use this file", async () => {
    const files = fakeFileServices({ pickOpen: vi.fn(async () => picked) });
    await openChoice({
      files,
      rpc: vi.fn(async (method: string) => {
        if (method === "tracker.inspect")
          return { ...TRACKER_PREVIEW, isTracker: false, dataRows: 1 };
        return snap();
      }),
    });
    await click("Open an existing tracker");
    expect(
      await screen.findByRole("button", { name: "Use this file" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pick another" })).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Use this spreadsheet" }),
    ).toBeNull();
  });

  it("the done step names the file, shows the three notes and no sheet link", async () => {
    const files = fakeFileServices({ pickOpen: vi.fn(async () => picked) });
    await openChoice({
      files,
      rpc: vi.fn(async (method: string) => {
        if (method === "tracker.inspect") return { ...TRACKER_PREVIEW };
        if (method === "tracker.open")
          return snap({
            backend: "excel-file",
            source: { name: "Old.xlsx", id: "f1" },
          });
        return snap();
      }),
    });
    await click("Open an existing tracker");
    await skipSites();
    const scope = within(screen.getByRole("main"));
    expect(scope.getByText("Old.xlsx")).toBeTruthy();
    expect(scope.getByText("Good to know")).toBeTruthy();
    expect(
      scope.getByText(/Chrome may ask for access to this file again/),
    ).toBeTruthy();
    expect(
      scope.getByText(/On another computer, wait for your cloud storage/),
    ).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Open sheet/ })).toBeNull();
  });

  it("opening a file never calls Google when no Google sheet was there", async () => {
    const files = fakeFileServices({ pickOpen: vi.fn(async () => picked) });
    const { getToken, signOut } = await openChoice({ files });
    await click("Open an existing tracker");
    await skipSites();
    expect(getToken).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
  });
});

function fireName(value: string) {
  fireEvent.input(screen.getByLabelText("File name"), { target: { value } });
}

/** The text of an element with its line breaks and runs of spaces collapsed, as a reader sees it. */
const textOf = (el: Element) =>
  (el.textContent ?? "").replace(/\s+/g, " ").trim();
