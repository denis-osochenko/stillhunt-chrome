import { PRODUCT_NAME } from "@/config";
// @vitest-environment happy-dom
import { screen, waitFor } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { fakeExcelFiles as fakeFiles } from "@@/test/helpers/services";
import {
  TRACKER_PREVIEW,
  click,
  setup,
  skipSites,
  snap,
} from "@@/test/helpers/onboarding";

/** The fake files, storing every handle as "id1". */
const fakeExcelFiles = (over: Parameters<typeof fakeFiles>[0] = {}) =>
  fakeFiles({ store: vi.fn(async () => {}), ...over });

const picked = (name = "Mine.xlsx") =>
  ({ name }) as unknown as FileSystemFileHandle;

const codeError = (code: string) => Object.assign(new Error(code), { code });

/** Excel file → Open an existing tracker. */
async function openDialog(over: Parameters<typeof setup>[0] = {}) {
  const s = setup(over);
  await click("Excel file");
  await click("Open an existing tracker");
  return s;
}

/** rpc that answers the Excel open calls: `preview` for the inspect, a snapshot for the open. */
const rpcOpening = (preview: unknown) =>
  vi.fn(async (m: string) => {
    if (m === "tracker.inspectExcel") {
      if (preview instanceof Error) throw preview;
      return preview;
    }
    if (m === "tracker.open")
      return snap({
        backend: "excel",
        source: { name: "Mine.xlsx", id: "id1" },
      });
    return snap();
  });

describe("Onboarding: open an existing Excel file (excel PRD §4.4)", () => {
  it("a file that is already a tracker opens at once, with no preview", async () => {
    const files = fakeExcelFiles({
      pickExisting: vi.fn(async () => picked()),
    });
    const { rpc, getToken, spreadsheet } = await openDialog({
      rpc: rpcOpening({ ...TRACKER_PREVIEW }),
      files,
    });
    expect(
      await screen.findByRole("heading", {
        name: "Show your tracker on job sites",
      }),
    ).toBeTruthy();
    expect(files.allowAccess).toHaveBeenCalledWith("id1");
    expect(rpc).toHaveBeenCalledWith("tracker.open", {
      type: "excel",
      fileId: "id1",
      name: "Mine.xlsx",
    });
    expect(getToken).not.toHaveBeenCalled();
    expect(spreadsheet).not.toHaveBeenCalled();
    await skipSites();
    expect(screen.getByText("Mine.xlsx", { selector: "strong" })).toBeTruthy();
  });

  it("a file without Company and Title is previewed; nothing is written before Use this file (M4)", async () => {
    const preview = {
      ...TRACKER_PREVIEW,
      isTracker: false,
      tab: "Sheet1",
      missingColumns: ["Company", "Title"],
      missingTabs: ["Statuses"],
      dataRows: 3,
    };
    const files = fakeExcelFiles({
      pickExisting: vi.fn(async () => picked()),
    });
    const { rpc } = await openDialog({ rpc: rpcOpening(preview), files });
    expect(
      await screen.findByRole("heading", {
        name: "Use “Mine.xlsx” as your tracker?",
      }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        `It doesn't look like a tracker yet. ${PRODUCT_NAME} will add to the tab “Sheet1”: the columns Company, Title; and the tabs Statuses. It has 3 rows; nothing is removed, and rows are then kept sorted by status and date.`,
      ),
    ).toBeTruthy();
    expect(files.allowAccess).toHaveBeenCalledWith(
      vi.mocked(files.store).mock.calls[0]?.[0],
    );
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(["tracker.inspectExcel"]);

    await click("Use this file");
    expect(files.allowAccess).toHaveBeenCalledWith("id1");
    expect(rpc).toHaveBeenLastCalledWith(
      "tracker.open",
      expect.objectContaining({ fileId: "id1" }),
    );
    expect(
      await screen.findByRole("heading", {
        name: "Show your tracker on job sites",
      }),
    ).toBeTruthy();
  });

  it("Pick another on the preview opens the dialog again", async () => {
    const files = fakeExcelFiles({
      pickExisting: vi.fn(async () => picked()),
    });
    await openDialog({
      rpc: rpcOpening({ ...TRACKER_PREVIEW, isTracker: false }),
      files,
    });
    await click("Pick another");
    await waitFor(() => expect(files.pickExisting).toHaveBeenCalledTimes(2));
  });

  it("closing the open dialog returns to the choice and changes nothing (M3)", async () => {
    const files = fakeExcelFiles({ pickExisting: vi.fn(async () => null) });
    const { rpc } = await openDialog({ files });
    await waitFor(() => expect(files.pickExisting).toHaveBeenCalledTimes(1));
    expect(
      screen.getByRole("heading", {
        name: "Create or open your Excel tracker",
      }),
    ).toBeTruthy();
    expect(files.store).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("a password-protected file is refused with its message; nothing is written (M5)", async () => {
    const files = fakeExcelFiles({
      pickExisting: vi.fn(async () => picked("Locked.xlsx")),
    });
    const { rpc } = await openDialog({
      rpc: rpcOpening(codeError("FileEncrypted")),
      files,
    });
    expect((await screen.findByRole("alert")).textContent).toBe(
      `“Locked.xlsx” has a password, so ${PRODUCT_NAME} can't read it. Remove the password in Excel, or pick another file.`,
    );
    expect(screen.getByRole("button", { name: "Pick another" })).toBeTruthy();
    expect(files.allowAccess).toHaveBeenCalledWith(
      vi.mocked(files.store).mock.calls[0]?.[0],
    );
    expect(rpc).not.toHaveBeenCalledWith("tracker.open", expect.anything());
    expect(rpc).not.toHaveBeenCalledWith(
      "tracker.createExcel",
      expect.anything(),
    );
    await click("Back");
    expect(
      screen.getByRole("heading", {
        name: "Create or open your Excel tracker",
      }),
    ).toBeTruthy();
  });

  it("a file that is not a readable .xlsx is refused with its message", async () => {
    const files = fakeExcelFiles({
      pickExisting: vi.fn(async () => picked("Old.xls")),
    });
    await openDialog({ rpc: rpcOpening(codeError("FileNotExcel")), files });
    expect((await screen.findByRole("alert")).textContent).toBe(
      `“Old.xls” isn't an Excel file ${PRODUCT_NAME} can read. In Excel, save it as .xlsx and try again.`,
    );
    expect(files.allowAccess).toHaveBeenCalledWith(
      vi.mocked(files.store).mock.calls[0]?.[0],
    );
  });

  it("a file that holds something that cannot be kept names it", async () => {
    const files = fakeExcelFiles({
      pickExisting: vi.fn(async () => picked("Charts.xlsx")),
    });
    await openDialog({
      rpc: rpcOpening(
        Object.assign(new Error("a chart"), { code: "FileUnsupported" }),
      ),
      files,
    });
    expect((await screen.findByRole("alert")).textContent).toBe(
      `“Charts.xlsx” contains a chart, which ${PRODUCT_NAME} can't keep safely. Pick another file, or create a new tracker.`,
    );
  });

  it("a view-only file is refused as one that can't be changed", async () => {
    const files = fakeExcelFiles({
      pickExisting: vi.fn(async () => picked()),
    });
    await openDialog({
      rpc: rpcOpening({ ...TRACKER_PREVIEW, canEdit: false }),
      files,
    });
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Can't use “Mine.xlsx”: it can't be changed.",
    );
    expect(files.allowAccess).toHaveBeenCalledWith(
      vi.mocked(files.store).mock.calls[0]?.[0],
    );
  });

  it("refused access: Try again asks Chrome once more and opens the file", async () => {
    const files = fakeExcelFiles({
      pickExisting: vi.fn(async () => picked()),
      allowAccess: vi
        .fn()
        .mockRejectedValueOnce(codeError("FileAccess"))
        .mockResolvedValueOnce(undefined),
    });
    const { rpc } = await openDialog({
      rpc: rpcOpening({ ...TRACKER_PREVIEW }),
      files,
    });
    expect((await screen.findByRole("alert")).textContent).toBe(
      `${PRODUCT_NAME} needs to change this file to keep your tracker.`,
    );
    expect(screen.getByRole("button", { name: "Pick another" })).toBeTruthy();
    await click("Try again");
    expect(
      await screen.findByRole("heading", {
        name: "Show your tracker on job sites",
      }),
    ).toBeTruthy();
    expect(files.allowAccess).toHaveBeenCalledTimes(3);
    expect(rpc).toHaveBeenCalledWith(
      "tracker.open",
      expect.objectContaining({ fileId: "id1" }),
    );
  });

  it("a failure of the picker itself shows the generic copy", async () => {
    const files = fakeExcelFiles({
      pickExisting: vi.fn(async () => {
        throw new Error("boom");
      }),
    });
    await openDialog({ files });
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Something went wrong. Try again.",
    );
  });
});
