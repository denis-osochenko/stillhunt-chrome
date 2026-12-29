// @vitest-environment happy-dom
import { fireEvent, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { fileProblem } from "@/errors";
import type { FileServices } from "@/platform/file-access";
import { click, snap, TRACKER_PREVIEW } from "@@/test/helpers/onboarding";
import { fakeFileServices, renderSection } from "@@/test/helpers/services";
import Onboarding from "./Onboarding.svelte";

afterEach(() => {
  document.title = "";
});

const FILE = { fileId: "h1", name: "Job tracker.xlsx" };
const excelSnap = () =>
  snap({ backend: "excel", source: { name: FILE.name, id: FILE.fileId } });
const answers = (over: Record<string, () => unknown> = {}) =>
  vi.fn(async (method: string) => {
    const own = over[method];
    if (own) return own();
    if (method === "tracker.create")
      return { snapshot: excelSnap(), folderMoveFailed: false };
    if (method === "tracker.inspect") return TRACKER_PREVIEW;
    return excelSnap();
  });

function setup(
  o: {
    rpc?: ReturnType<typeof answers>;
    files?: Partial<FileServices>;
    props?: Record<string, unknown>;
  } = {},
) {
  const rpc = o.rpc ?? answers();
  const files = fakeFileServices({
    pickNew: vi.fn(async () => FILE),
    pickExisting: vi.fn(async () => FILE),
    ...o.files,
  });
  const getToken = vi.fn(async () => "tok");
  renderSection(Onboarding as never, { ...o.props, rpc, getToken }, { files });
  return { rpc, files, getToken };
}

const card = (name: RegExp) =>
  screen.getByRole("button", { name }) as HTMLButtonElement;
const text = () => document.body.textContent?.replace(/\s+/g, " ") ?? "";
const described = (el: Element) =>
  (el.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent)
    .join(" ")
    .replace(/\s+/g, " ");

describe("the storage step", () => {
  it("offers the two cards, Excel first and recommended, and asks Google nothing", () => {
    const { getToken } = setup();
    expect(
      screen.getByRole("heading", { name: "Where should your tracker live?" }),
    ).toBeTruthy();
    expect(text()).toContain(
      "Either way it's yours: a normal spreadsheet you can open, edit and keep.",
    );
    expect(text()).toContain("You can switch later in Settings.");
    const [excel, google] = screen.getAllByRole("button");
    expect(excel).toBe(card(/^Excel file/));
    expect(google).toBe(card(/^Google Sheets/));
    expect(described(card(/^Excel file/))).toContain("Recommended");
    expect(described(card(/^Excel file/))).toContain(
      "A file on your computer. Changes save almost instantly, with no limits and no Google sign-in.",
    );
    expect(described(card(/^Excel file/))).toContain(
      "Backup and sync are up to you: keep it in a folder your cloud storage syncs, such as Google Drive, OneDrive or Dropbox.",
    );
    expect(described(card(/^Google Sheets/))).toContain(
      "A sheet in your Google Drive. Nothing to install, and it opens on any device. Changes take a moment, and Google limits how many you can make per minute.",
    );
    expect(described(card(/^Google Sheets/))).toContain(
      "Needs a Google sign-in.",
    );
    expect(described(card(/^Google Sheets/))).not.toContain("Recommended");
    expect(text()).not.toContain("Your current tracker stays");
    expect(getToken).not.toHaveBeenCalled();
  });

  it("disables Excel where the browser cannot open files, and recommends Google Sheets", () => {
    setup({ files: { supported: vi.fn(() => false) } });
    expect(card(/^Excel file/).disabled).toBe(true);
    expect(described(card(/^Excel file/))).toContain(
      `This browser doesn't let ${PRODUCT_NAME} open files. Use Google Sheets, or Google Chrome.`,
    );
    expect(described(card(/^Excel file/))).not.toContain("Recommended");
    expect(described(card(/^Google Sheets/))).toContain("Recommended");
  });

  it("while switching, says the old tracker stays and how to move a sheet", async () => {
    const onCancel = vi.fn();
    setup({ props: { switching: { from: "google-sheets" }, onCancel } });
    expect(text()).toContain(
      "Your current tracker stays where it is. To bring its jobs along, open a copy of it as an existing tracker.",
    );
    expect(
      screen.getByText("How to move a Google Sheet to Excel").tagName,
    ).toBe("SUMMARY");
    expect(text()).toContain(
      "In Google Sheets choose File > Download > Microsoft Excel (.xlsx), save it where you want to keep it, then open it here.",
    );
    expect(text()).not.toContain("every computer");
    await click("Cancel");
    expect(onCancel).toHaveBeenCalledTimes(1);
    await click(/^Excel file/);
    expect((await screen.findByRole("status")).textContent?.trim()).toBe(
      "This changes the tracker on every computer that uses this Chrome profile.",
    );
  });
});

describe("Excel: create or open", () => {
  it("shows the Excel choices and the warning, without the Google account", async () => {
    setup();
    await click(/^Excel file/);
    const create = await screen.findByRole("button", {
      name: "Create a new tracker",
    });
    expect(described(create)).toContain(
      "A new Excel file, set up and ready. Name and place come next.",
    );
    expect(described(card(/Open an existing tracker/))).toContain(
      "Pick an Excel file you already use.",
    );
    expect(text()).toContain(
      `Don't edit this file in Excel while you use ${PRODUCT_NAME}. Changes made in both at the same time can be lost.`,
    );
    expect(text()).not.toContain("Wrong Google account?");
    expect(text()).not.toContain("every computer");
    await click("Back");
    expect(
      await screen.findByText("You can switch later in Settings."),
    ).toBeTruthy();
  });

  it("says which file to open for a tracker from another computer", () => {
    setup({ props: { elsewhere: { id: "f1", name: "Jobs.xlsx" } } });
    expect(screen.getByRole("status").textContent?.trim()).toBe(
      "Your tracker is the Excel file “Jobs.xlsx”. Open it on this computer.",
    );
    expect(card(/Open an existing tracker/)).toBeTruthy();
  });
});

describe("Excel: new tracker", () => {
  const toForm = async () => {
    await click(/^Excel file/);
    await click("Create a new tracker");
  };

  it("has the name, the tip and the warning, and creates on Choose where to save", async () => {
    const { files, rpc } = setup();
    await toForm();
    const name = (await screen.findByLabelText(
      "File name",
    )) as HTMLInputElement;
    expect(name.value).not.toContain(".xlsx");
    expect(text()).toContain("Tip: save it in a synced folder");
    expect(text()).toContain(
      "Keeping it backed up and in sync is up to you. The easy way: save it in a folder your cloud storage already syncs, such as Google Drive, OneDrive, Dropbox or iCloud Drive.",
    );
    expect(text()).toContain(
      "Already have a tracker file? Go Back and open it; saving over it erases it.",
    );
    await fireEvent.click(screen.getByLabelText(/One status per job/));
    await fireEvent.input(name, { target: { value: "Search" } });
    await click("Choose where to save");
    expect(files.pickNew).toHaveBeenCalledWith("Search.xlsx");
    expect(rpc).toHaveBeenCalledWith("tracker.create", {
      type: "excel",
      fileId: "h1",
      title: FILE.name,
      statusMode: "single",
    });
  });

  it("disables the button for a blank name; Back returns", async () => {
    setup();
    await toForm();
    await fireEvent.input(await screen.findByLabelText("File name"), {
      target: { value: " " },
    });
    expect(card(/Choose where to save/).disabled).toBe(true);
    await click("Back");
    expect(
      await screen.findByRole("button", { name: "Create a new tracker" }),
    ).toBeTruthy();
  });

  it("ends with the file name and the three notes, without a link", async () => {
    const onFinished = vi.fn();
    setup({ props: { onFinished } });
    await toForm();
    await click("Choose where to save");
    await click("Continue");
    expect(await screen.findByText("All set")).toBeTruthy();
    expect(text()).toContain("Tracker: Job tracker.xlsx");
    expect(screen.getByText("Good to know")).toBeTruthy();
    expect(
      screen
        .getAllByRole("listitem")
        .map((li) => li.textContent?.replace(/\s+/g, " ").trim()),
    ).toEqual([
      'Chrome may ask for access to this file again. If it offers "Allow on every visit", choose it.',
      `Don't edit this file in Excel while you use ${PRODUCT_NAME}. Changes made in both at the same time can be lost.`,
      "On another computer, wait for your cloud storage to finish syncing, then open the same file there.",
    ]);
    expect(screen.queryByRole("link")).toBeNull();
    await click("Open board");
    expect(onFinished).toHaveBeenCalled();
  });

  it("says why a created file did not load", async () => {
    const rpc = answers({
      "tracker.create": () => ({
        snapshot: {
          ...excelSnap(),
          stale: true,
          error: {
            code: "FileProblem",
            message: "another program is using it",
            problem: { kind: "busy" },
          },
        },
        folderMoveFailed: false,
      }),
    });
    setup({ rpc });
    await toForm();
    await click("Choose where to save");
    await click("Continue");
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Can't use “Job tracker.xlsx”: another program is using it.",
    );
  });
});

describe("Excel: open", () => {
  const open = async () => {
    await click(/^Excel file/);
    await click("Open an existing tracker");
  };

  it("previews another file, and Use this file opens it", async () => {
    const rpc = answers({
      "tracker.inspect": () => ({ ...TRACKER_PREVIEW, isTracker: false }),
    });
    setup({ rpc });
    await open();
    expect(
      await screen.findByRole("heading", {
        name: "Use “Job tracker.xlsx” as your tracker?",
      }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pick another" })).toBeTruthy();
    await click("Use this file");
    expect(rpc).toHaveBeenCalledWith("tracker.open", {
      type: "excel",
      fileId: "h1",
      name: FILE.name,
    });
  });

  it("says that access is needed, with Try again and Pick another", async () => {
    const allow = vi.fn(async () => true).mockResolvedValueOnce(false);
    const { rpc, files } = setup({ files: { allow } });
    await open();
    expect((await screen.findByRole("alert")).textContent).toBe(
      `${PRODUCT_NAME} needs to change this file to keep your tracker.`,
    );
    await click("Pick another");
    expect(files.pickExisting).toHaveBeenCalledTimes(2);
    expect(
      await screen.findByRole("button", { name: "Continue" }),
    ).toBeTruthy();
    expect(rpc).toHaveBeenCalledWith("tracker.open", expect.anything());
  });

  it("Try again opens after access is allowed", async () => {
    const allow = vi.fn(async () => true).mockResolvedValueOnce(false);
    const { rpc } = setup({ files: { allow } });
    await open();
    await click("Try again");
    expect(
      await screen.findByRole("button", { name: "Continue" }),
    ).toBeTruthy();
    expect(rpc).toHaveBeenCalledWith("tracker.open", expect.anything());
  });

  it("refuses a file it cannot read, with Pick another and Back", async () => {
    const rpc = answers({
      "tracker.inspect": () => {
        throw fileProblem("password");
      },
    });
    setup({ rpc });
    await open();
    expect((await screen.findByRole("alert")).textContent).toBe(
      `“Job tracker.xlsx” has a password, so ${PRODUCT_NAME} can't read it. Remove the password in Excel, or pick another file.`,
    );
    expect(screen.getByRole("button", { name: "Pick another" })).toBeTruthy();
    await click("Back");
    expect(
      await screen.findByRole("button", { name: "Open an existing tracker" }),
    ).toBeTruthy();
  });
});
