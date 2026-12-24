// @vitest-environment happy-dom
import { fireEvent, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import {
  CHOICE_HEADING,
  click,
  defaultTitle,
  setup,
  skipSites,
  snap,
  TRACKER_PREVIEW,
} from "@@/test/helpers/onboarding";

/** A stand-in for the picker's handle: only `name` reaches the tracker. */
const handle = (name: string) => ({ name }) as FileSystemFileHandle;

const excelSnap = (over: Partial<ReturnType<typeof snap>> = {}) =>
  snap({
    backend: "excel-file",
    source: { name: "Job tracker 2026-12.xlsx", id: "file-id" },
    ...over,
  });

/** From the storage step to the Excel Create-or-open step. */
async function toExcelChoice() {
  await click(/Excel file/);
  await screen.findByText(CHOICE_HEADING);
}

describe("Onboarding with the Excel file backend", () => {
  afterEach(() => {
    document.title = "";
  });

  describe("the storage choice (PRD §4.1)", () => {
    it("offers the Excel card first with its recommendation and the footer", async () => {
      setup();
      expect(
        await screen.findByRole("heading", {
          name: "Where should your tracker live?",
        }),
      ).toBeTruthy();
      expect(
        screen.getByText(
          "Either way it's yours: a normal spreadsheet you can open, edit and keep.",
        ),
      ).toBeTruthy();
      const excel = await screen.findByRole("button", { name: /^Excel file/ });
      expect((excel as HTMLButtonElement).disabled).toBe(false);
      expect(
        screen.getByText(
          /A file on your computer\. Changes save almost instantly, with no limits and no Google sign-in\./,
        ),
      ).toBeTruthy();
      expect(
        screen.getByText(
          /Backup and sync are up to you: keep it in a folder your cloud storage syncs, such as Google Drive, OneDrive or Dropbox\./,
        ),
      ).toBeTruthy();
      expect(
        screen.getByRole("button", { name: /^Google Sheets/ }),
      ).toBeTruthy();
      expect(screen.getByText("Recommended")).toBeTruthy();
      expect(
        screen.getByText("You can switch later in Settings."),
      ).toBeTruthy();
      expect(
        screen.queryByRole("button", { name: "Sign in with Google" }),
      ).toBeNull();
    });

    it("a browser without the file dialogs disables the card and tags Google", async () => {
      setup({ noFilePickers: true });
      const excel = await screen.findByRole("button", { name: /^Excel file/ });
      expect((excel as HTMLButtonElement).disabled).toBe(true);
      expect(
        screen.getByText(
          `This browser doesn't let ${PRODUCT_NAME} open files. Use Google Sheets, or Google Chrome.`,
        ),
      ).toBeTruthy();
      // The tag moved to the Google card: it is the only one, and Excel has none.
      expect(screen.getAllByText("Recommended")).toHaveLength(1);
    });
  });

  describe("Create or open (PRD §4.2)", () => {
    it("shows the two cards, the warning, and goes Back to the storage choice", async () => {
      setup();
      await toExcelChoice();
      expect(
        screen.getByText(
          "A new Excel file, set up and ready. Name and place come next.",
        ),
      ).toBeTruthy();
      expect(
        screen.getByText("Pick an Excel file you already use."),
      ).toBeTruthy();
      expect(
        screen.getByText(
          `Don't edit this file in Excel while you use ${PRODUCT_NAME}. Changes made in both at the same time can be lost.`,
        ),
      ).toBeTruthy();
      expect(screen.queryByText(/Wrong Google account\?/)).toBeNull();
      await click("Back");
      await screen.findByRole("heading", {
        name: "Where should your tracker live?",
      });
    });

    it("a profile whose file this computer never opened starts here with its note (PRD §7.3)", async () => {
      setup({
        rpc: vi.fn(async (method: string) =>
          method === "tracker.storage"
            ? { type: "excel-file", name: "Job tracker.xlsx", hasFile: false }
            : snap(),
        ),
      });
      await screen.findByText(CHOICE_HEADING);
      expect(
        screen.getByText(
          /Your tracker is the Excel file “Job tracker\.xlsx”\. Open it on this computer\./,
        ),
      ).toBeTruthy();
    });
  });

  describe("the new tracker form (PRD §4.3)", () => {
    /** From Create or open to the form. */
    async function toForm() {
      await toExcelChoice();
      await click(/Create a new tracker/);
      await screen.findByRole("heading", { name: "New tracker" });
    }

    it("asks for the name without the extension and tips about a synced folder", async () => {
      setup();
      await toForm();
      const input = screen.getByLabelText("File name") as HTMLInputElement;
      expect(input.value).toBe(defaultTitle);
      expect(screen.getByText(".xlsx")).toBeTruthy();
      expect(screen.getByText("Tip: save it in a synced folder")).toBeTruthy();
      expect(
        screen.getByText(
          /Keeping it backed up and in sync is up to you\. The easy way: save it in a folder your cloud storage already syncs, such as Google Drive, OneDrive, Dropbox or iCloud Drive\./,
        ),
      ).toBeTruthy();
      expect(screen.getByText(/Already have a tracker file\? Go/)).toBeTruthy();
      expect(screen.getByText(/saving over it erases it\./)).toBeTruthy();
      expect(
        screen.getByRole("button", { name: "Choose where to save" }),
      ).toBeTruthy();
    });

    it("an empty name disables the save button", async () => {
      setup();
      await toForm();
      fireEvent.input(screen.getByLabelText("File name"), {
        target: { value: "" },
      });
      expect(
        (
          screen.getByRole("button", {
            name: "Choose where to save",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(true);
    });

    it("closing the save dialog returns to the form and creates nothing", async () => {
      const rpc = vi.fn(async () => null);
      setup({ rpc });
      await toForm();
      await click("Choose where to save");
      await screen.findByRole("heading", { name: "New tracker" });
      expect(rpc).not.toHaveBeenCalledWith("tracker.create", expect.anything());
    });

    it("saving creates the tracker and ends with the file notes (PRD §4.5)", async () => {
      const rpc = vi.fn(async (method: string) =>
        method === "tracker.create"
          ? { snapshot: excelSnap(), folderMoveFailed: false }
          : snap(),
      );
      setup({
        rpc,
        files: { save: vi.fn(async () => handle("Job tracker 2026-12.xlsx")) },
        extra: { onFinished: vi.fn() },
      });
      await toForm();
      await click("Choose where to save");
      await screen.findByRole("heading", {
        name: "Show your tracker on job sites",
      });
      expect(rpc).toHaveBeenCalledWith("tracker.create", {
        type: "excel-file",
        statusMode: "history",
        fileId: "file-id",
      });
      await skipSites();
      expect(
        await screen.findByRole("heading", { name: "All set" }),
      ).toBeTruthy();
      expect(screen.getByText("Job tracker 2026-12.xlsx")).toBeTruthy();
      expect(screen.getByText("Good to know")).toBeTruthy();
      expect(
        screen.getByText(
          /Chrome may ask for access to this file again\. If it offers "Allow on every visit", choose it\./,
        ),
      ).toBeTruthy();
      expect(
        screen.getByText(
          /Don't edit this file in Excel while you use .* Changes made in both at the same time can be lost\./,
        ),
      ).toBeTruthy();
      expect(
        screen.getByText(
          /On another computer, wait for your cloud storage to finish syncing, then open the same file there\./,
        ),
      ).toBeTruthy();
      // §8.1 row 4: the file name, and no link to it.
      expect(screen.queryByRole("link", { name: /Open sheet/ })).toBeNull();
      expect(screen.getByRole("button", { name: "Open board" })).toBeTruthy();
    });
  });

  describe("opening an existing file (PRD §4.4)", () => {
    it("a closed open dialog returns to the choice", async () => {
      setup();
      await toExcelChoice();
      await click(/Open an existing tracker/);
      await screen.findByText(CHOICE_HEADING);
    });

    it("refused change access lands on its own step and Try again continues when granted", async () => {
      let allowed = false;
      setup({
        files: {
          open: vi.fn(async () => handle("Job tracker.xlsx")),
          requestAccess: vi.fn(async () => allowed),
        },
      });
      await toExcelChoice();
      await click(/Open an existing tracker/);
      await screen.findByRole("heading", { name: "Permission needed" });
      expect(screen.getByRole("alert").textContent?.trim()).toBe(
        `${PRODUCT_NAME} needs to change this file to keep your tracker.`,
      );
      await click("Try again");
      await screen.findByRole("heading", { name: "Permission needed" });
      allowed = true;
      await click("Try again");
      await screen.findByRole("heading", {
        name: "Show your tracker on job sites",
      });
    });

    it("Pick another reopens the dialog", async () => {
      let mode: "file" | "closed" = "file";
      setup({
        files: {
          open: vi.fn(async () =>
            mode === "file" ? handle("Job tracker.xlsx") : null,
          ),
          requestAccess: vi.fn(async () => false),
        },
      });
      await toExcelChoice();
      await click(/Open an existing tracker/);
      await screen.findByRole("heading", { name: "Permission needed" });
      mode = "closed";
      await click("Pick another");
      await screen.findByText(CHOICE_HEADING);
    });

    it("a file that is not a tracker yet is confirmed with “Use this file”", async () => {
      setup({
        rpc: vi.fn(async (method: string) =>
          method === "tracker.inspect"
            ? { ...TRACKER_PREVIEW, isTracker: false }
            : snap(),
        ),
        files: { open: vi.fn(async () => handle("Old sheet.xlsx")) },
      });
      await toExcelChoice();
      await click(/Open an existing tracker/);
      await screen.findByRole("button", { name: "Use this file" });
      expect(
        screen.queryByRole("button", { name: "Use this spreadsheet" }),
      ).toBeNull();
      await click("Use this file");
      await screen.findByRole("heading", {
        name: "Show your tracker on job sites",
      });
    });
  });

  describe("when the page was opened to switch trackers", () => {
    it("explains what switching does and how to move a Google Sheet (PRD §6)", async () => {
      setup({ extra: { switching: true } });
      expect(
        await screen.findByText(
          "Your current tracker stays where it is. To bring its jobs along, open a copy of it as an existing tracker.",
        ),
      ).toBeTruthy();
      expect(
        screen.getByText("How to move a Google Sheet to Excel"),
      ).toBeTruthy();
      expect(
        screen.getByText(
          "This changes the tracker on every computer that uses this Chrome profile.",
        ),
      ).toBeTruthy();
    });
  });
});
