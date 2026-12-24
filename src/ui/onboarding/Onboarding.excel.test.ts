// @vitest-environment happy-dom
// excel HLD §10: set-up of a tracker file, arrow by arrow.
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";
import { fakeFileServices } from "@@/test/fakes/excel/files";
import {
  click,
  setup,
  snap,
  TRACKER_PREVIEW,
  type Setup,
} from "@@/test/helpers/onboarding";
import { trackerTitle } from "@/tracker/title";

afterEach(() => {
  cleanup();
  document.title = "";
});

const made = { id: "new1", name: "Job tracker.xlsx" };
const old = { id: "old1", name: "Jobs.xlsx" };
const excelSnap = snap({
  backend: "excel-file",
  source: { name: "Jobs.xlsx", id: "x" },
});

const rpcFor = (preview: object | Error = TRACKER_PREVIEW) =>
  vi.fn(async (method: string) => {
    if (method === "tracker.create")
      return { snapshot: excelSnap, folderMoveFailed: false };
    if (method === "tracker.inspect") {
      if (preview instanceof Error) throw preview;
      return preview;
    }
    return excelSnap;
  });

function start(over: Setup = {}, files = {}) {
  const services = fakeFileServices({
    pickNew: vi.fn(async () => made),
    pickExisting: vi.fn(async () => old),
    ...files,
  });
  const s = setup({
    atStorage: true,
    rpc: rpcFor(),
    files: services,
    ...over,
  });
  return { ...s, files: services };
}

const heading = () => screen.getByRole("heading", { level: 2 }).textContent;
const atHeading = (text: string) => waitFor(() => expect(heading()).toBe(text));
const excel = () => click(/^Excel file/);
const text = () => document.body.textContent?.replace(/\s+/g, " ") ?? "";
const WHERE = "Where should your tracker live?";
const CHOOSE = "Start a new tracker or use one you already have?";

describe("set-up: the storage choice", () => {
  it("comes first, with both cards and no Google call", async () => {
    const t = start();
    expect(heading()).toBe(WHERE);
    expect(
      screen.getByRole("button", { name: /^Excel file/ }).textContent,
    ).toContain("Recommended");
    expect(
      screen.getByRole("button", { name: /^Google Sheets/ }).textContent,
    ).toContain("Needs a Google sign-in.");
    expect(text()).toContain("You can switch later in Settings.");
    expect(text()).not.toContain("Your current tracker stays where it is.");
    expect(text()).toContain("Step 1 of 3");
    expect(t.getToken).not.toHaveBeenCalled();
  });

  it("disables Excel where the browser can't open files", () => {
    start({}, { canPick: () => false });
    const card = screen.getByRole("button", { name: /^Excel file/ });
    expect((card as HTMLButtonElement).disabled).toBe(true);
    expect(card.textContent?.replace(/\s+/g, " ")).toContain(
      `This browser doesn't let ${PRODUCT_NAME} open files. Use Google Sheets, or Google Chrome.`,
    );
    expect(card.textContent).not.toContain("Recommended");
    expect(
      screen.getByRole("button", { name: /^Google Sheets/ }).textContent,
    ).toContain("Recommended");
  });

  it("adds the switch text for a connected tracker", () => {
    start({ extra: { snapshot: snap() } });
    expect(text()).toContain("Your current tracker stays where it is.");
    expect(text()).toContain("How to move a Google Sheet to Excel");
  });

  it("goes back to it from both branches", async () => {
    start();
    await excel();
    await atHeading(CHOOSE);
    await click("Back");
    expect(heading()).toBe(WHERE);
    await click(/^Google Sheets/);
    await click("Back"); // from sign-in
    expect(heading()).toBe(WHERE);
  });
});

describe("set-up: a new file", () => {
  async function form(over: Setup = {}, files = {}) {
    const t = start(over, files);
    await excel();
    await click(/Create a new tracker/);
    return t;
  }

  it("proposes a name, saves where the dialog says and shows the notes", async () => {
    const t = await form();
    expect(heading()).toBe("New tracker");
    const name = screen.getByLabelText("File name") as HTMLInputElement;
    expect(name.value).toBe(trackerTitle(new Date()));
    expect(text()).toContain("Tip: save it in a synced folder");
    expect(text()).toContain("saving over it erases it.");
    expect(text()).not.toContain("Wrong Google account?");
    await fireEvent.click(screen.getByLabelText(/One status per job/));
    await fireEvent.input(name, { target: { value: " My: jobs.XLSX " } });
    await click("Choose where to save");
    expect(t.files.pickNew).toHaveBeenCalledWith("My- jobs.xlsx");
    await click("Continue");
    expect(t.rpc).toHaveBeenCalledWith("tracker.create", {
      type: "excel-file",
      statusMode: "single",
      fileId: "new1",
    });
    expect(text()).toContain("Tracker: Jobs.xlsx");
    expect(text()).toContain("Good to know");
    expect(text()).toContain("Allow on every visit");
    expect(screen.queryByRole("link", { name: "Open sheet" })).toBeNull();
    expect(t.getToken).not.toHaveBeenCalled();
    expect(t.signOut).not.toHaveBeenCalled();
    expect(t.rpc).not.toHaveBeenCalledWith("auth.changed", expect.anything());
  });

  it("stays on the form when the dialog is closed", async () => {
    const t = await form({}, { pickNew: vi.fn(async () => null) });
    await click("Choose where to save");
    await atHeading("New tracker");
    expect(t.rpc).not.toHaveBeenCalled();
  });

  it("needs a name", async () => {
    await form();
    await fireEvent.input(screen.getByLabelText("File name"), {
      target: { value: " .xlsx" },
    });
    expect(
      (
        screen.getByRole("button", {
          name: "Choose where to save",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("says when the file can't be saved and returns to the form", async () => {
    const rpc = vi.fn(async () => {
      throw new TrackerError(
        "FileProblem",
        "Can't use “Job tracker.xlsx”: it can't be changed",
      );
    });
    await form({ rpc });
    await click("Choose where to save");
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Can't use “Job tracker.xlsx”: it can't be changed.",
    );
    await click("Try again");
    expect(heading()).toBe("New tracker");
  });

  it("says when the save dialog itself fails", async () => {
    const t = await form(
      {},
      {
        pickNew: vi.fn(async () => {
          throw new DOMException("blocked", "SecurityError");
        }),
      },
    );
    await click("Choose where to save");
    await atHeading("Something went wrong");
    expect(screen.getByRole("alert").textContent).not.toBe("");
    await click("Try again");
    await atHeading("New tracker");
    expect(t.rpc).not.toHaveBeenCalled();
  });

  it("says when the open dialog itself fails", async () => {
    const t = start(
      {},
      {
        pickExisting: vi.fn(async () => {
          throw new DOMException("no database", "InvalidStateError");
        }),
      },
    );
    await excel();
    await click(/Open an existing tracker/);
    await atHeading("Something went wrong");
    await click("Try again");
    await atHeading(CHOOSE);
    expect(t.rpc).not.toHaveBeenCalled();
  });

  it("asks before queued changes are dropped, then uses the same file", async () => {
    let calls = 0;
    const rpc = vi.fn(async (method: string) => {
      if (method === "tracker.load") return snap({ pendingWrites: 2 });
      if (calls++ === 0) throw new TrackerError("PendingWrites", "waiting");
      return { snapshot: excelSnap, folderMoveFailed: false };
    });
    const t = await form({ rpc, extra: { snapshot: snap() } });
    await click("Choose where to save");
    await click("Discard and continue");
    await screen.findByRole("button", { name: "Continue" });
    expect(rpc).toHaveBeenLastCalledWith("tracker.create", {
      type: "excel-file",
      statusMode: "history",
      fileId: "new1",
      discardPending: true,
    });
    expect(t.files.pickNew).toHaveBeenCalledTimes(1);
  });

  it("goes back to the choice", async () => {
    await form();
    await click("Back");
    expect(heading()).toBe(CHOOSE);
  });
});

describe("set-up: an existing file", () => {
  async function open(over: Setup = {}, files = {}) {
    const t = start(over, files);
    await excel();
    await click(/Open an existing tracker/);
    return t;
  }

  it("opens a tracker at once", async () => {
    const t = await open();
    await screen.findByRole("button", { name: "Continue" });
    expect(t.rpc).toHaveBeenCalledWith("tracker.inspect", {
      type: "excel-file",
      fileId: "old1",
    });
    expect(t.files.request).toHaveBeenCalledWith("old1");
    expect(t.rpc).toHaveBeenCalledWith("tracker.open", {
      type: "excel-file",
      fileId: "old1",
      name: "Jobs.xlsx",
    });
    expect(t.getToken).not.toHaveBeenCalled();
  });

  it("stays at the choice when the dialog is closed", async () => {
    const t = await open({}, { pickExisting: vi.fn(async () => null) });
    await atHeading(CHOOSE);
    expect(t.rpc).not.toHaveBeenCalled();
  });

  it("previews another workbook and asks for access on Use this file", async () => {
    const preview = {
      ...TRACKER_PREVIEW,
      isTracker: false,
      tab: "List",
      missingColumns: ["Status"],
      dataRows: 3,
    };
    const t = await open({ rpc: rpcFor(preview) });
    await atHeading("Use “Jobs.xlsx” as your tracker?");
    expect(text()).toContain("add to the tab “List”: the columns Status.");
    expect(t.files.request).not.toHaveBeenCalled();
    expect(t.rpc).not.toHaveBeenCalledWith("tracker.open", expect.anything());
    await click("Use this file");
    expect(t.files.request).toHaveBeenCalledWith("old1");
    await screen.findByRole("button", { name: "Continue" });
  });

  it("goes back to the choice when Pick another is closed", async () => {
    const pickExisting = vi
      .fn()
      .mockResolvedValueOnce(old)
      .mockResolvedValueOnce(null);
    await open(
      { rpc: rpcFor({ ...TRACKER_PREVIEW, isTracker: false }) },
      { pickExisting },
    );
    await click("Pick another");
    await atHeading(CHOOSE);
  });

  it("shows the refused access, with Try again", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const t = await open({}, { request });
    await atHeading("Allow changes to “Jobs.xlsx”");
    expect(screen.getByRole("alert").textContent?.trim()).toBe(
      `${PRODUCT_NAME} needs to change this file to keep your tracker.`,
    );
    expect(t.rpc).not.toHaveBeenCalledWith("tracker.open", expect.anything());
    await click("Try again");
    await screen.findByRole("button", { name: "Continue" });
  });

  it.each([
    [
      { reason: "password" },
      `“Jobs.xlsx” has a password, so ${PRODUCT_NAME} can't read it. Remove the password in Excel, or pick another file.`,
    ],
    [
      { reason: "not-readable" },
      `“Jobs.xlsx” isn't an Excel file ${PRODUCT_NAME} can read. In Excel, save it as .xlsx and try again.`,
    ],
    [
      { reason: "unsupported", what: "macros" },
      `“Jobs.xlsx” contains macros, which ${PRODUCT_NAME} can't keep safely. Pick another file, or create a new tracker.`,
    ],
    [{ reason: "busy" }, "Can't use “Jobs.xlsx”: it is busy."],
  ])("refuses a file with %o", async (file, message) => {
    const error = Object.assign(
      new TrackerError("FileProblem", "Can't use “Jobs.xlsx”: it is busy"),
      { file },
    );
    const t = await open({ rpc: rpcFor(error) });
    await atHeading("Can't use this file");
    expect(screen.getByRole("alert").textContent?.trim()).toBe(message);
    expect(t.rpc).not.toHaveBeenCalledWith("tracker.open", expect.anything());
    t.files.pickExisting = vi.fn(async () => null);
    await click("Back");
    expect(heading()).toBe(CHOOSE);
  });
});

describe("set-up: switching and another computer", () => {
  const create = async () => {
    await click(/Create a new tracker/);
    await click("Choose where to save");
    await screen.findByRole("button", { name: "Continue" });
  };

  it.each([
    ["from Google Sheets", snap(), false, 1],
    ["with a Google account stored", excelSnap, true, 1],
    ["from another file", excelSnap, false, 0],
  ])("signs out of Google %s", async (_, snapshot, account, times) => {
    const signOut = vi.fn(async () => {
      throw new Error("offline");
    });
    const t = start({
      extra: { snapshot },
      signOut,
      hasAccount: vi.fn(async () => account),
    });
    await excel();
    expect(text()).toContain(
      "This changes the tracker on every computer that uses this Chrome profile.",
    );
    await create();
    expect(signOut).toHaveBeenCalledTimes(times);
    expect(t.getToken).not.toHaveBeenCalled();
  });

  it("starts at Create or open for a file this computer lacks", async () => {
    start({
      extra: {
        snapshot: snap({
          backend: "excel-file",
          source: { name: "Jobs.xlsx", id: "x" },
          error: { code: "FileNotHere", message: "not here" },
        }),
      },
    });
    expect(heading()).toBe(CHOOSE);
    expect(text()).toContain(
      "Your tracker is the Excel file “Jobs.xlsx”. Open it on this computer.",
    );
    expect(text()).not.toContain("This changes the tracker on every computer");
  });
});
