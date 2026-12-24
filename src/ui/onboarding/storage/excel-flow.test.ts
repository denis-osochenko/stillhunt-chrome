// @vitest-environment happy-dom
/** The Excel side of set-up, as the user goes through it (Excel PRD §4). */
import { fireEvent, screen } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";
import { excelSnapshot } from "@@/test/helpers/excel-snapshot";
import {
  click,
  setup as base,
  skipSites,
  snap,
  TRACKER_PREVIEW,
  type Setup,
} from "@@/test/helpers/onboarding";
import { fakeSiteServices } from "@@/test/helpers/services";
import { fileNameOf } from "./excel-flow";

const FILE = { fileId: "f1", name: "Jobs.xlsx" };
const CHOICE = "Start a new tracker or use one you already have?";
const heading = (name: string) => screen.findByRole("heading", { name });
const nameField = () => screen.getByLabelText<HTMLInputElement>("File name");
const foreign = {
  ...TRACKER_PREVIEW,
  tab: "Leads",
  isTracker: false,
  missingColumns: ["Company", "Title"],
  dataRows: 2,
};

/** Answers by method; an Error is thrown. */
const answers = (over: Record<string, unknown> = {}) => {
  const all: Record<string, unknown> = {
    "tracker.create": { snapshot: excelSnapshot(), folderMoveFailed: false },
    "tracker.inspect": TRACKER_PREVIEW,
    "tracker.open": excelSnapshot(),
    ...over,
  };
  return vi.fn(async (method: string, params?: unknown) => {
    void params;
    const a = all[method];
    if (a instanceof Error) throw a;
    return a;
  });
};
const setup = (over: Setup = {}) =>
  base({ storage: "Excel file", rpc: answers(), ...over });
const methods = (rpc: ReturnType<typeof vi.fn>) =>
  rpc.mock.calls.map((c) => c[0] as string);

describe("a new Excel tracker", () => {
  it.each(["history", "single"] as const)(
    "is created in the chosen place without Google (%s)",
    async (statusMode) => {
      const chooseNew = vi.fn(async () => FILE);
      const s = setup({ files: { chooseNew } });
      await click("Create a new tracker");
      await heading("New tracker");
      expect(nameField().value).toMatch(/^Job tracker \d{4}-\d{2}$/);
      if (statusMode === "single")
        await fireEvent.click(screen.getByLabelText(/^One status per job/));
      await fireEvent.input(nameField(), { target: { value: "My jobs" } });
      await click("Choose where to save");
      await skipSites();
      expect(chooseNew).toHaveBeenCalledWith("My jobs");
      expect(s.rpc).toHaveBeenCalledWith("tracker.create", {
        type: "excel",
        statusMode,
        fileId: "f1",
      });
      expect(s.getToken).not.toHaveBeenCalled();
      expect(s.signOut).not.toHaveBeenCalled();
      expect(screen.getByText("Good to know")).toBeDefined();
      expect(screen.queryByRole("link")).toBeNull();
    },
  );

  it("says what saving over a file does, and gives the synced-folder tip", async () => {
    setup();
    await click("Create a new tracker");
    const page = (await heading("New tracker")).closest("main");
    const text = page?.textContent.replace(/\s+/g, " ");
    expect(text).toContain(
      "Already have a tracker file? Go Back and open it; saving over it erases it.",
    );
    expect(text).toContain("Tip: save it in a synced folder");
    await click("Back");
    await heading(CHOICE);
  });

  it("a closed save dialog returns to the form as it was", async () => {
    const s = setup();
    await click("Create a new tracker");
    await fireEvent.input(nameField(), { target: { value: "Mine" } });
    await click("Choose where to save");
    expect(nameField().value).toBe("Mine");
    expect(s.rpc).not.toHaveBeenCalled();
  });

  it("a name is needed", async () => {
    setup();
    await click("Create a new tracker");
    await fireEvent.input(nameField(), { target: { value: "  " } });
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Choose where to save",
      }).disabled,
    ).toBe(true);
  });

  it("a failed creation can be tried again in the same file", async () => {
    const rpc = answers({ "tracker.create": new TrackerError("Unknown", "x") });
    const chooseNew = vi.fn(async () => FILE);
    setup({ rpc, files: { chooseNew } });
    await click("Create a new tracker");
    await click("Choose where to save");
    await heading("Something went wrong");
    rpc.mockImplementation(answers());
    await click("Try again");
    await skipSites();
    expect(chooseNew).toHaveBeenCalledTimes(1);
  });

  it("a dialog that fails shows an error; Back returns to the form", async () => {
    setup({
      files: { chooseNew: vi.fn(() => Promise.reject(new Error("no"))) },
    });
    await click("Create a new tracker");
    await click("Choose where to save");
    await heading("Something went wrong");
    await click("Back");
    await heading("New tracker");
  });

  it("asks before dropping changes that wait for the Google sheet", async () => {
    const rpc = answers({ "tracker.load": snap({ pendingWrites: 2 }) });
    const accept = rpc.getMockImplementation();
    rpc.mockImplementation(async (method, params) => {
      if (
        method === "tracker.create" &&
        !(params as { discardPending?: boolean }).discardPending
      )
        throw new TrackerError("PendingWrites", "x");
      return accept?.(method, params);
    });
    setup({ rpc, files: { chooseNew: async () => FILE } });
    await click("Create a new tracker");
    await click("Choose where to save");
    await heading("Discard 2 pending writes?");
    await click("Discard and continue");
    await skipSites();
    expect(rpc).toHaveBeenCalledWith(
      "tracker.create",
      expect.objectContaining({ discardPending: true }),
    );
  });
});

describe("an existing Excel file", () => {
  let chooseExisting: ReturnType<
    typeof vi.fn<() => Promise<typeof FILE | null>>
  >;
  beforeEach(() => {
    chooseExisting = vi.fn(async () => FILE);
  });

  it("a tracker opens at once", async () => {
    const s = setup({ files: { chooseExisting } });
    await click("Open an existing tracker");
    await skipSites();
    expect(methods(s.rpc)).toEqual(["tracker.inspect", "tracker.open"]);
    expect(s.rpc).toHaveBeenLastCalledWith("tracker.open", {
      type: "excel",
      ...FILE,
    });
  });

  it("a closed dialog returns to the choice", async () => {
    chooseExisting.mockResolvedValue(null);
    const s = setup({ files: { chooseExisting } });
    await click("Open an existing tracker");
    await heading(CHOICE);
    expect(s.rpc).not.toHaveBeenCalled();
  });

  it("any other file is previewed, and opened only on Use this file", async () => {
    const s = setup({
      rpc: answers({ "tracker.inspect": foreign }),
      files: { chooseExisting },
    });
    await click("Open an existing tracker");
    await heading("Use “Jobs.xlsx” as your tracker?");
    expect(methods(s.rpc)).toEqual(["tracker.inspect"]);
    expect(s.files.requestAccess).not.toHaveBeenCalled();
    await click("Use this file");
    await skipSites();
    expect(methods(s.rpc)).toEqual(["tracker.inspect", "tracker.open"]);
  });

  it("Pick another on the preview returns to the choice", async () => {
    setup({
      rpc: answers({ "tracker.inspect": foreign }),
      files: { chooseExisting },
    });
    await click("Open an existing tracker");
    await click("Pick another");
    await heading(CHOICE);
  });

  it("refused access: Try again asks again, Pick another chooses again", async () => {
    const requestAccess = vi.fn(async () => false);
    const s = setup({ files: { chooseExisting, requestAccess } });
    await click("Open an existing tracker");
    expect((await screen.findByRole("alert")).textContent.trim()).toBe(
      `${PRODUCT_NAME} needs to change this file to keep your tracker.`,
    );
    expect(methods(s.rpc)).not.toContain("tracker.open");
    await click("Try again");
    expect(requestAccess).toHaveBeenCalledTimes(2);
    await click("Pick another");
    expect(chooseExisting).toHaveBeenCalledTimes(2);
    await screen.findByRole("button", { name: "Try again" });
    requestAccess.mockResolvedValue(true);
    await click("Try again");
    await skipSites();
  });

  it.each([
    ["FilePassword", "“Jobs.xlsx” has a password"],
    ["FileUnreadable", "“Jobs.xlsx” isn't an Excel file"],
    ["FileUnsupported", "Pick another file, or create a new tracker."],
  ] as const)(
    "%s is refused on the choice step; the next choice clears it",
    async (code, text) => {
      const rpc = answers({ "tracker.inspect": new TrackerError(code, "x") });
      const s = setup({ rpc, files: { chooseExisting } });
      await click("Open an existing tracker");
      expect((await screen.findByRole("alert")).textContent).toContain(text);
      await heading(CHOICE);
      expect(methods(s.rpc)).toEqual(["tracker.inspect"]);
      await click("Create a new tracker");
      expect(screen.queryByRole("alert")).toBeNull();
    },
  );

  it("a file refused while it is opened says so too; other failures show the error step", async () => {
    const rpc = answers({
      "tracker.open": new TrackerError("FileProblem", "it can't be changed"),
    });
    setup({ rpc, files: { chooseExisting } });
    await click("Open an existing tracker");
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Can't use “Jobs.xlsx”: it can't be changed.",
    );
    rpc.mockImplementation(
      answers({ "tracker.open": new TrackerError("Unknown", "x") }),
    );
    await click("Open an existing tracker");
    await heading("Something went wrong");
    rpc.mockImplementation(
      answers({ "tracker.inspect": new TrackerError("Unknown", "x") }),
    );
    await click("Back");
    await click("Open an existing tracker");
    await heading("Something went wrong");
    rpc.mockImplementation(answers());
    await click("Try again");
    await skipSites();
  });
});

describe("around a switch", () => {
  const files = { chooseExisting: async () => FILE };

  it("from Google Sheets, finishing signs out of Google and warns before", async () => {
    const s = setup({ files, extra: { current: snap() } });
    expect(
      await screen.findByText(
        /on every computer that uses this Chrome profile/,
      ),
    ).toBeDefined();
    await click("Open an existing tracker");
    await skipSites();
    expect(s.signOut).toHaveBeenCalledTimes(1);
  });

  it("a sign-out that fails does not undo the switch", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    setup({
      files,
      signOut: vi.fn(() => Promise.reject(new Error("x"))),
      extra: { current: snap() },
    });
    await click("Open an existing tracker");
    await skipSites();
    warn.mockRestore();
  });

  it("another computer's tracker starts at the choice, with its name", async () => {
    base({
      storage: null,
      rpc: answers(),
      files,
      sites: fakeSiteServices(),
      extra: { current: excelSnapshot(["FileNotHere"]) },
    });
    await heading(CHOICE);
    expect(
      screen.getByText(
        "Your tracker is the Excel file “Jobs.xlsx”. Open it on this computer.",
      ),
    ).toBeDefined();
    expect(screen.queryByText(/every computer that uses/)).toBeNull();
    await click("Open an existing tracker");
    await skipSites();
  });
});

describe("fileNameOf", () => {
  it.each([
    [" Jobs ", "Jobs"],
    ["Jobs.xlsx", "Jobs"],
    ["2026/12: jobs?", "2026-12- jobs-"],
  ])("%j becomes %j", (typed, name) => {
    expect(fileNameOf(typed)).toBe(name);
  });
});
