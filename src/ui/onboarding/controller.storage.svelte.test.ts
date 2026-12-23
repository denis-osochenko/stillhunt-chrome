import { describe, expect, it, vi } from "vitest";
import { until } from "@@/test/helpers/until";
import { controllerSetup as setup } from "@@/test/helpers/onboarding";
import { fakeExcelFiles } from "@@/test/helpers/services";

describe("onboarding controller: the storage choice (excel PRD §4.1)", () => {
  it("starts on the storage choice and does not check Google", () => {
    const { ctl, getToken } = setup();
    expect(ctl.step).toBe("storage");
    expect(ctl.heading).toBe("Where should your tracker live?");
    expect(getToken).not.toHaveBeenCalled();
  });

  it("starts on Create or open when a stored Excel tracker has no file here", () => {
    const { ctl } = setup({}, { storedFile: { name: "Mine.xlsx" } });
    expect(ctl.step).toBe("excelChoice");
    expect(ctl.storedFile).toEqual({ name: "Mine.xlsx" });
  });

  it("chooseExcel goes to Create or open where the browser has pickers", () => {
    const { ctl } = setup();
    ctl.chooseExcel();
    expect(ctl.step).toBe("excelChoice");
  });

  it("chooseExcel is ignored where the browser has no file pickers", () => {
    const { ctl } = setup({
      files: fakeExcelFiles({ supported: vi.fn(() => false) }),
    });
    expect(ctl.excelSupported).toBe(false);
    ctl.chooseExcel();
    expect(ctl.step).toBe("storage");
  });

  it("chooseGoogle is not re-entrant while the silent check runs", async () => {
    const { ctl, getToken } = setup({
      getToken: vi.fn(() => new Promise<string>(() => {})),
    });
    void ctl.chooseGoogle();
    await ctl.chooseGoogle();
    expect(getToken).toHaveBeenCalledTimes(1);
    expect(ctl.checking).toBe(true);
  });

  it("back from Google's sign-in and choice returns to the storage choice", async () => {
    const { ctl } = setup({
      getToken: vi.fn(async () => {
        throw new Error("signed out");
      }),
    });
    await ctl.chooseGoogle();
    expect(ctl.step).toBe("signIn");
    ctl.back();
    expect(ctl.step).toBe("storage");
  });

  it("back from the Google choice returns to the storage choice", async () => {
    const { ctl } = setup();
    await ctl.chooseGoogle();
    expect(ctl.step).toBe("newOrExisting");
    ctl.back();
    expect(ctl.step).toBe("storage");
  });

  it("back from Create or open returns to the storage choice", () => {
    const { ctl } = setup();
    ctl.chooseExcel();
    ctl.back();
    expect(ctl.step).toBe("storage");
  });

  it("back from the Excel form returns to Create or open", () => {
    const { ctl } = setup();
    ctl.chooseExcel();
    ctl.excel.chooseNew();
    expect(ctl.step).toBe("excelNew");
    ctl.back();
    expect(ctl.step).toBe("excelChoice");
  });

  it("names the Excel steps in their headings", () => {
    const { ctl } = setup();
    ctl.chooseExcel();
    expect(ctl.heading).toBe("Create or open your Excel tracker");
    ctl.excel.chooseNew();
    expect(ctl.heading).toBe("New tracker");
  });

  it("reports a switch when a tracker is connected, and not otherwise", () => {
    expect(setup().ctl.switching).toBe(false);
    expect(setup({}, { currentBackend: "excel" }).ctl.switching).toBe(true);
  });

  it("offers Cancel on the storage choice only when set-up can be left", () => {
    expect(setup().ctl.canCancel).toBe(false);
    expect(setup({}, { onCancel: vi.fn() }).ctl.canCancel).toBe(true);
  });
});

describe("a switch from Google Sheets to Excel (excel PRD §6)", () => {
  it("signs out of Google once, though the Excel snapshot is pushed before the open answers", async () => {
    // The page's current backend is a live read of the snapshot; the worker's push changes it before the RPC answers.
    let current: "google-sheets" | "excel" | null = "google-sheets";
    const signOut = vi.fn(async () => {});
    const handle = { name: "Mine.xlsx" } as unknown as FileSystemFileHandle;
    const rpc = vi.fn(async (method: string) => {
      if (method === "tracker.inspectExcel")
        return {
          tab: "Tracker",
          isTracker: true,
          missingColumns: [],
          missingTabs: [],
          dataRows: 0,
          canEdit: true,
        };
      if (method === "tracker.open") {
        current = "excel"; // the pushed snapshot arrives first
        return { backend: "excel", source: { id: "h1", name: "Mine.xlsx" } };
      }
      return { backend: null };
    });
    const { ctl } = setup(
      {
        rpc: rpc as never,
        signOut,
        files: fakeExcelFiles({ pickExisting: vi.fn(async () => handle) }),
      },
      {
        get currentBackend() {
          return current;
        },
      },
    );
    await ctl.chooseExcel();
    await ctl.excel.chooseExisting();
    await until(() => expect(signOut).toHaveBeenCalledTimes(1));
    expect(ctl.step).toBe("sites");
  });
});
