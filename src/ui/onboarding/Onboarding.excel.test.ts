// @vitest-environment happy-dom
import { PRODUCT_NAME } from "@/config";
import { fireEvent, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TrackerError } from "@/errors";
import {
  click,
  created,
  setup,
  skipSites,
  snap,
  TRACKER_PREVIEW,
  type Setup,
} from "@@/test/helpers/onboarding";
import { fakeTrackerFiles, pickedFile } from "@@/test/helpers/services";

const excelSnap = (over = {}) =>
  snap({
    backend: "excel",
    source: { name: "Jobs.xlsx", id: "file-id-0001" },
    ...over,
  });

const excelRpc = (preview = TRACKER_PREVIEW) =>
  vi.fn(async (method: string) =>
    method === "tracker.create"
      ? { ...created(), snapshot: excelSnap() }
      : method === "tracker.inspect"
        ? { ...preview }
        : excelSnap(),
  );

const excel = (over: Setup = {}) =>
  setup({ storage: "excel", rpc: excelRpc(), ...over });

const heading = () => screen.getByRole("heading", { level: 2 }).textContent;

afterEach(() => {
  document.title = "";
  vi.restoreAllMocks();
});

describe("Onboarding: storage choice", () => {
  it("comes first and asks nothing of Google", () => {
    const { getToken, rpc } = setup({ storage: "none" });
    expect(heading()).toBe("Where should your tracker live?");
    const cards = screen.getAllByRole("button");
    expect(cards.map((c) => c.getAttribute("aria-labelledby"))).toEqual([
      "storage-excel",
      "storage-sheets",
    ]);
    expect(screen.getByText("Recommended")).toBeTruthy();
    expect(screen.getByText("You can switch later in Settings.")).toBeTruthy();
    expect(screen.queryByText(/stays where it is/)).toBeNull();
    expect(getToken).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("disables Excel where the browser does not open files", () => {
    setup({
      storage: "none",
      files: fakeTrackerFiles({ supported: () => false }),
    });
    const card = screen.getByRole("button", { name: /^Excel file/ });
    expect((card as HTMLButtonElement).disabled).toBe(true);
    expect(card.textContent?.replace(/\s+/g, " ")).toContain(
      `This browser doesn't let ${PRODUCT_NAME} open files. Use Google Sheets, or Google Chrome.`,
    );
    expect(
      screen.getByRole("button", { name: /^Google Sheets/ }).textContent,
    ).toContain("Recommended");
  });

  it("Excel goes on to create or open, with its warning, and Back returns", async () => {
    const { getToken } = excel();
    await screen.findByRole("button", { name: /Create a new tracker/ });
    expect(screen.getByText(/Don't edit this file in Excel/)).toBeTruthy();
    expect(screen.getByText(/A new Excel file, set up and ready/)).toBeTruthy();
    expect(screen.queryByText("Wrong Google account?")).toBeNull();
    await click("Back");
    expect(heading()).toBe("Where should your tracker live?");
    expect(getToken).not.toHaveBeenCalled();
  });
});

describe("Onboarding: a new Excel tracker", () => {
  const toForm = async (over: Setup = {}) => {
    const s = excel(over);
    await click(/Create a new tracker/);
    return s;
  };

  it("saves into the picked file, without Google", async () => {
    const files = fakeTrackerFiles({ create: vi.fn(async () => pickedFile()) });
    const { rpc, getToken, signOut } = await toForm({ files });
    expect(heading()).toBe("New tracker");
    expect(screen.getByText("Tip: save it in a synced folder")).toBeTruthy();
    const name = screen.getByLabelText<HTMLInputElement>("File name");
    expect(name.value).not.toContain(".xlsx");
    await fireEvent.input(name, { target: { value: " Jobs " } });
    await click("Choose where to save");
    await skipSites();
    expect(files.create).toHaveBeenCalledWith("Jobs.xlsx");
    expect(rpc).toHaveBeenCalledWith("tracker.create", {
      type: "excel",
      statusMode: "history",
      fileId: "file-id-0001",
    });
    expect(screen.getByText("Jobs.xlsx")).toBeTruthy();
    expect(screen.getByText("Good to know")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Open sheet" })).toBeNull();
    expect(getToken).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
  });

  it("stays on the form when the dialog is closed", async () => {
    const { rpc, files } = await toForm();
    await click("Choose where to save");
    expect(files.create).toHaveBeenCalled();
    expect(heading()).toBe("New tracker");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("shows why it could not be created, and tries the same file again", async () => {
    const rpc = vi
      .fn()
      .mockRejectedValueOnce(
        new TrackerError("FileProblem", "Can't use “Jobs.xlsx”: busy."),
      )
      .mockResolvedValue({ ...created(), snapshot: excelSnap() });
    const files = fakeTrackerFiles({ create: vi.fn(async () => pickedFile()) });
    await toForm({ rpc, files });
    await click("Choose where to save");
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "Can't use “Jobs.xlsx”: busy.",
    );
    await click("Try again");
    await skipSites();
    expect(files.create).toHaveBeenCalledTimes(1);
  });

  it("signs out of Google after switching from a Sheet", async () => {
    const files = fakeTrackerFiles({ create: vi.fn(async () => pickedFile()) });
    const { signOut } = excel({
      files,
      extra: { current: snap(), onCancel: () => {} },
    });
    expect(
      await screen.findByText(/changes the tracker on every computer/),
    ).toBeTruthy();
    await click(/Create a new tracker/);
    await click("Choose where to save");
    await skipSites();
    expect(signOut).toHaveBeenCalledTimes(1);
  });
});

describe("Onboarding: an existing Excel file", () => {
  const open = async (over: Setup = {}) => {
    const picked = pickedFile();
    const files = fakeTrackerFiles({ open: vi.fn(async () => picked) });
    const s = excel({ files, ...over });
    await click(/Open an existing tracker/);
    return { ...s, picked };
  };

  it("gives the file the tracker's id only once it has been read", async () => {
    const adopt = vi.fn(async () => "tracker-id");
    const picked = pickedFile({ adopt });
    const rpc = excelRpc({ ...TRACKER_PREVIEW, isTracker: false });
    excel({
      rpc,
      files: fakeTrackerFiles({ open: vi.fn(async () => picked) }),
    });
    await click(/Open an existing tracker/);
    await screen.findByRole("button", { name: "Use this file" });
    expect(adopt).not.toHaveBeenCalled();
    await click("Use this file");
    await skipSites();
    expect(rpc).toHaveBeenCalledWith("tracker.open", {
      type: "excel",
      fileId: "tracker-id",
      name: "Jobs.xlsx",
    });
  });

  it("opens a tracker at once", async () => {
    const { rpc } = await open();
    await skipSites();
    expect(rpc.mock.calls.slice(0, 2)).toEqual([
      ["tracker.inspect", { type: "excel", fileId: "file-id-0001" }],
      [
        "tracker.open",
        { type: "excel", fileId: "file-id-0001", name: "Jobs.xlsx" },
      ],
    ]);
  });

  it("previews any other file until Use this file", async () => {
    const rpc = excelRpc({ ...TRACKER_PREVIEW, isTracker: false });
    await open({ rpc });
    await screen.findByRole("button", { name: "Use this file" });
    expect(rpc).toHaveBeenCalledTimes(1);
    await click("Use this file");
    await skipSites();
  });

  it("asks again when Chrome refuses to let the file be changed", async () => {
    const allow = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    const files = fakeTrackerFiles({
      open: vi.fn(async () => pickedFile({ allow })),
    });
    const { rpc } = excel({ files });
    await click(/Open an existing tracker/);
    expect((await screen.findByRole("alert")).textContent).toContain(
      `${PRODUCT_NAME} needs to change this file to keep your tracker.`,
    );
    expect(screen.getByRole("button", { name: "Pick another" })).toBeTruthy();
    expect(rpc).not.toHaveBeenCalled();
    await click("Try again");
    await skipSites();
  });

  it("returns to the choice when the dialog is closed", async () => {
    const { rpc } = excel();
    await click(/Open an existing tracker/);
    expect(
      await screen.findByRole("button", { name: /Create a new tracker/ }),
    ).toBeTruthy();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("starts at open, naming the file this computer has not got", async () => {
    const current = excelSnap({
      error: { code: "NoFile", message: "Open it." },
    });
    const { files } = setup({ storage: "none", extra: { current } });
    expect(
      (await screen.findByRole("status")).textContent?.replace(/\s+/g, " "),
    ).toContain(
      "Your tracker is the Excel file “Jobs.xlsx”. Open it on this computer.",
    );
    await click(/Open an existing tracker/);
    expect(files.open).toHaveBeenCalledWith({
      id: "file-id-0001",
      name: "Jobs.xlsx",
    });
  });

  it("offers to move a Sheet when switching", () => {
    setup({
      storage: "none",
      extra: { current: snap(), onCancel: () => {} },
    });
    expect(screen.getByText(/stays where it is/)).toBeTruthy();
    expect(
      screen.getByText("How to move a Google Sheet to Excel"),
    ).toBeTruthy();
  });
});
