import { PRODUCT_NAME } from "@/config";
// @vitest-environment happy-dom
import { screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { fakeExcelFiles } from "@@/test/helpers/services";
import { click, setup, skipSites, snap } from "@@/test/helpers/onboarding";

const picked = { name: "Mine.xlsx" } as unknown as FileSystemFileHandle;

/** A file opened as the tracker, answering the open with `snapshot`. */
function openFile(
  snapshot = snap({
    backend: "excel",
    source: { name: "Mine.xlsx", id: "id1" },
  }),
  extra: Record<string, unknown> = {},
) {
  const files = fakeExcelFiles({ pickExisting: vi.fn(async () => picked) });
  const rpc = vi.fn(async (m: string) => {
    if (m === "tracker.inspectExcel")
      return {
        tab: "Tracker",
        isTracker: true,
        missingColumns: [],
        missingTabs: [],
        dataRows: 0,
        canEdit: true,
      };
    if (m === "tracker.open") return snapshot;
    return snap();
  });
  const s = setup({ rpc, files, extra });
  return { ...s, rpc, files };
}

async function reachDone(s: ReturnType<typeof openFile>, heading = "All set") {
  await click("Excel file");
  await click("Open an existing tracker");
  await screen.findByRole("heading", {
    name: "Show your tracker on job sites",
  });
  await skipSites();
  await screen.findByRole("heading", { name: heading });
}

describe("Onboarding: the Excel done step (excel PRD §4.5)", () => {
  it("names the file as plain text, gives the three notes, and Open board finishes", async () => {
    const onFinished = vi.fn();
    const s = openFile(undefined, { onFinished });
    await reachDone(s);
    expect(screen.getByText("Mine.xlsx", { selector: "strong" })).toBeTruthy();
    expect(
      screen.getByText(
        'Chrome may ask for access to this file again. If it offers "Allow on every visit", choose it.',
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        `Don't edit this file in Excel while you use ${PRODUCT_NAME}. Changes made in both at the same time can be lost.`,
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "On another computer, wait for your cloud storage to finish syncing, then open the same file there.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Open sheet/ })).toBeNull();
    await click("Open board");
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it("says the tracker is connected but not loaded when the snapshot has a problem", async () => {
    const s = openFile(
      snap({
        backend: "excel",
        source: { name: "Mine.xlsx", id: "id1" },
        error: {
          code: "FileMissing",
          message: "it was moved, renamed or deleted",
        },
        stale: true,
      }),
    );
    await reachDone(s, "Connected, but not loaded");
    expect(screen.getByRole("alert").textContent).toContain(
      "The file is connected.",
    );
  });

  it("a first set-up with Excel does not sign out of Google", async () => {
    const s = openFile();
    await reachDone(s);
    expect(s.signOut).not.toHaveBeenCalled();
  });

  it("a switch from Google Sheets to Excel signs out of Google and tells the worker (excel PRD §6)", async () => {
    const s = openFile(undefined, { currentBackend: "google-sheets" });
    await reachDone(s);
    expect(s.signOut).toHaveBeenCalledTimes(1);
    expect(s.rpc).toHaveBeenCalledWith("auth.changed", { signedIn: false });
  });

  it("a switch shows that the change applies on every computer that uses the profile", async () => {
    setup({ extra: { currentBackend: "google-sheets" } });
    await click("Excel file");
    expect(
      screen.getByText(
        "This changes the tracker on every computer that uses this Chrome profile.",
      ),
    ).toBeTruthy();
  });

  it("a sign-out that fails is not an error: the tracker is connected anyway", async () => {
    const signOut = vi.fn(async () => {
      throw new Error("offline");
    });
    setup({
      signOut,
      extra: { currentBackend: "google-sheets" },
      files: fakeExcelFiles({ pickExisting: vi.fn(async () => picked) }),
      rpc: vi.fn(async (m: string) =>
        m === "tracker.inspectExcel"
          ? {
              tab: "Tracker",
              isTracker: true,
              missingColumns: [],
              missingTabs: [],
              dataRows: 0,
              canEdit: true,
            }
          : m === "tracker.open"
            ? snap({
                backend: "excel",
                source: { name: "Mine.xlsx", id: "id1" },
              })
            : snap(),
      ),
    });
    await click("Excel file");
    await click("Open an existing tracker");
    await screen.findByRole("heading", {
      name: "Show your tracker on job sites",
    });
    expect(signOut).toHaveBeenCalledTimes(1);
  });
});
