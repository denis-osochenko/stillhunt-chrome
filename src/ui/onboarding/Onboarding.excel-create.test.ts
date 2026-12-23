import { PRODUCT_NAME } from "@/config";
// @vitest-environment happy-dom
import { fireEvent, screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { until } from "@@/test/helpers/until";
import { fakeExcelFiles } from "@@/test/helpers/services";
import {
  click,
  defaultTitle,
  setup,
  skipSites,
  snap,
} from "@@/test/helpers/onboarding";

const newFile = (name = "Job tracker 2026-12.xlsx") =>
  ({ name }) as unknown as FileSystemFileHandle;

/** Excel file → Create a new tracker → the New tracker form. */
async function openForm(over: Parameters<typeof setup>[0] = {}) {
  const s = setup(over);
  await click("Excel file");
  await click("Create a new tracker");
  await screen.findByRole("heading", { name: "New tracker" });
  return s;
}

const rpcCreating = () =>
  vi.fn(async (m: string) =>
    m === "tracker.createExcel"
      ? snap({
          backend: "excel",
          source: { name: "Job tracker 2026-12.xlsx", id: "id1" },
        })
      : snap(),
  );

describe("Onboarding: create an Excel tracker (excel PRD §4.3)", () => {
  it("the name field leaves room for .xlsx, so a typed name plus the extension is within the limit", async () => {
    await openForm({ rpc: rpcCreating(), files: fakeExcelFiles() });
    expect(screen.getByLabelText<HTMLInputElement>("File name").maxLength).toBe(
      195,
    );
  });

  it("creates the tracker in the file the user saves, with no Google sign-in (M1)", async () => {
    const files = fakeExcelFiles({
      pickNew: vi.fn(async () => newFile()),
      store: vi.fn(async () => {}),
    });
    const { rpc, getToken, spreadsheet } = await openForm({
      rpc: rpcCreating(),
      files,
    });
    await click("Choose where to save");
    expect(files.pickNew).toHaveBeenCalledWith("Job tracker 2026-12.xlsx");
    await until(() =>
      expect(rpc).toHaveBeenCalledWith("tracker.createExcel", {
        fileId: vi.mocked(files.store).mock.calls[0]?.[0],
        name: "Job tracker 2026-12.xlsx",
        statusMode: "history",
      }),
    );
    expect(getToken).not.toHaveBeenCalled();
    expect(spreadsheet).not.toHaveBeenCalled();
    expect(
      await screen.findByRole("heading", {
        name: "Show your tracker on job sites",
      }),
    ).toBeTruthy();
    await skipSites();
    expect(screen.getByText("All set")).toBeTruthy();
  });

  it("creates in one-status-per-job mode when that is chosen", async () => {
    const files = fakeExcelFiles({ pickNew: vi.fn(async () => newFile()) });
    const { rpc } = await openForm({ rpc: rpcCreating(), files });
    await fireEvent.click(screen.getByLabelText(/One status per job/));
    await click("Choose where to save");
    await until(() =>
      expect(rpc).toHaveBeenCalledWith(
        "tracker.createExcel",
        expect.objectContaining({ statusMode: "single" }),
      ),
    );
  });

  it("with queued changes, the discard step comes before the save dialog, and Discard and continue creates the tracker", async () => {
    const files = fakeExcelFiles({
      pickNew: vi.fn(async () => newFile()),
      store: vi.fn(async () => {}),
    });
    const created = rpcCreating();
    const rpc = vi.fn(async (m: string) =>
      m === "tracker.load"
        ? snap({ backend: "google-sheets", pendingWrites: 2 })
        : created(m),
    );
    await openForm({ rpc: rpc as never, files });
    await click("Choose where to save");
    expect(
      await screen.findByRole("heading", { name: "Discard 2 pending writes?" }),
    ).toBeTruthy();
    expect(files.pickNew).not.toHaveBeenCalled();
    await click("Discard and continue");
    await until(() =>
      expect(rpc).toHaveBeenCalledWith(
        "tracker.createExcel",
        expect.objectContaining({ discardPending: true }),
      ),
    );
    expect(files.pickNew).toHaveBeenCalledWith("Job tracker 2026-12.xlsx");
  });

  it("shows the default name without .xlsx, the tip and the warning about existing files", async () => {
    await openForm();
    const input = screen.getByLabelText("File name") as HTMLInputElement;
    expect(input.value).toBe(defaultTitle);
    expect(screen.getByText(".xlsx")).toBeTruthy();
    expect(screen.getByText("Tip: save it in a synced folder")).toBeTruthy();
    expect(
      screen.getByText(
        (_, el) =>
          el?.tagName === "P" &&
          el.textContent?.includes("Already have a tracker file?") === true,
      ),
    ).toBeTruthy();
  });

  it("the status modes are radios, history selected by default", async () => {
    await openForm();
    expect(
      (screen.getByLabelText(/Status history/) as HTMLInputElement).checked,
    ).toBe(true);
    expect(
      (screen.getByLabelText(/One status per job/) as HTMLInputElement).checked,
    ).toBe(false);
  });

  it("closing the save dialog changes nothing and stays on the form (M3)", async () => {
    const files = fakeExcelFiles({ pickNew: vi.fn(async () => null) });
    const { rpc } = await openForm({ files });
    const input = screen.getByLabelText("File name") as HTMLInputElement;
    await fireEvent.input(input, { target: { value: "Mine" } });
    await click("Choose where to save");
    expect(files.pickNew).toHaveBeenCalledWith("Mine.xlsx");
    expect(screen.getByRole("heading", { name: "New tracker" })).toBeTruthy();
    expect((screen.getByLabelText("File name") as HTMLInputElement).value).toBe(
      "Mine",
    );
    expect(files.store).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalledWith(
      "tracker.createExcel",
      expect.anything(),
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a blank name disables Choose where to save", async () => {
    await openForm();
    await fireEvent.input(screen.getByLabelText("File name"), {
      target: { value: "  " },
    });
    expect(
      (
        screen.getByRole("button", {
          name: "Choose where to save",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("a failed create shows its reason in an alert on the form", async () => {
    const files = fakeExcelFiles({ pickNew: vi.fn(async () => newFile()) });
    const rpc = vi.fn(async (m: string) => {
      if (m === "tracker.createExcel")
        throw Object.assign(new Error("in use"), { code: "FileInUse" });
      return snap();
    });
    await openForm({ rpc, files });
    await click("Choose where to save");
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Can't use “Job tracker 2026-12.xlsx”: another program is using it.",
    );
    expect(screen.getByRole("heading", { name: "New tracker" })).toBeTruthy();
  });

  it("Back from the form returns to Create or open", async () => {
    await openForm();
    await click("Back");
    expect(
      await screen.findByRole("heading", {
        name: "Create or open your Excel tracker",
      }),
    ).toBeTruthy();
  });

  it("the choice step shows the warning and no Google account link", async () => {
    setup();
    await click("Excel file");
    await screen.findByRole("heading", {
      name: "Create or open your Excel tracker",
    });
    expect(
      screen.getByText(
        `Don't edit this file in Excel while you use ${PRODUCT_NAME}. Changes made in both at the same time can be lost.`,
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/Wrong Google account/)).toBeNull();
  });
});
