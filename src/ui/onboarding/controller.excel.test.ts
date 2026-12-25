import { describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";
import type { TrackerPreview } from "@/backends/types";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { Services } from "@/ui/shared/services";
import { fakeFileServices, fakeSiteServices } from "@@/test/helpers/services";
import { until } from "@@/test/helpers/until";
import { createOnboarding } from "./controller.svelte";

function snap(over: Partial<TrackerSnapshot> = {}): TrackerSnapshot {
  return {
    backend: "excel-file",
    source: { name: "Old.xlsx", id: "f1" },
    schema: null,
    rows: [],
    unknownLabels: [],
    loadedAt: 1,
    stale: false,
    pendingWrites: 0,
    readOnly: false,
    ...over,
  };
}

const preview = (over: Partial<TrackerPreview> = {}): TrackerPreview => ({
  tab: "Tracker",
  isTracker: true,
  missingColumns: [],
  missingTabs: [],
  dataRows: 0,
  canEdit: true,
  ...over,
});

type Over = {
  rpc?: (method: string, params?: unknown) => Promise<unknown>;
  files?: ReturnType<typeof fakeFileServices>;
  getToken?: () => Promise<string>;
  before?: TrackerSnapshot | null;
};

/** The Excel path with fake services; every Google call is a spy so a test can show it was not made. */
function setup(
  over: Over = {},
  opts: Parameters<typeof createOnboarding>[1] = {},
) {
  const rpc = vi.fn(
    over.rpc ??
      (async (method: string) => {
        if (method === "tracker.create")
          return { snapshot: snap(), folderMoveFailed: false };
        if (method === "tracker.inspect") return preview();
        if (method === "tracker.open") return snap();
        return snap();
      }),
  );
  const files = over.files ?? fakeFileServices();
  const getToken = vi.fn(over.getToken ?? (async () => "tok"));
  const signOut = vi.fn(async () => {});
  const services = {
    rpc,
    files,
    sites: fakeSiteServices(),
    auth: { getToken, signOut },
    pick: { spreadsheet: vi.fn(), folder: vi.fn() },
    snapshots: {
      read: vi.fn(async () => over.before ?? null),
      subscribe: vi.fn(),
    },
  } as unknown as Services;
  const ctl = createOnboarding(services, opts);
  return { ctl, rpc, files, getToken, signOut };
}

describe("onboarding controller: storage", () => {
  it("starts on the storage step and makes no Google call", () => {
    const { ctl, getToken } = setup();
    expect(ctl.step).toBe("storage");
    expect(ctl.backend).toBe("google-sheets");
    expect(getToken).not.toHaveBeenCalled();
  });

  it("with elsewhere, starts at the Excel choice", () => {
    const { ctl, getToken } = setup({}, { elsewhere: "Job tracker.xlsx" });
    expect(ctl.step).toBe("newOrExisting");
    expect(ctl.backend).toBe("excel-file");
    expect(ctl.elsewhere).toBe("Job tracker.xlsx");
    expect(getToken).not.toHaveBeenCalled();
  });

  it("the Excel card goes to the choice without any Google call", () => {
    const { ctl, getToken, signOut } = setup();
    ctl.chooseExcel();
    expect(ctl.step).toBe("newOrExisting");
    expect(ctl.backend).toBe("excel-file");
    expect(getToken).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
  });

  it("back from the Excel choice returns to storage", () => {
    const { ctl } = setup();
    ctl.chooseExcel();
    ctl.back();
    expect(ctl.step).toBe("storage");
  });

  it("back from sign-in returns to storage", async () => {
    const { ctl } = setup({
      getToken: async () => {
        throw new TrackerError("AuthExpired", "signed out");
      },
    });
    await ctl.chooseGoogle();
    expect(ctl.step).toBe("signIn");
    ctl.back();
    expect(ctl.step).toBe("storage");
  });

  it("the Google card checks silently and goes to the choice when signed in", async () => {
    const { ctl, getToken } = setup();
    await ctl.chooseGoogle();
    expect(getToken).toHaveBeenCalledWith(false);
    expect(ctl.step).toBe("newOrExisting");
    expect(ctl.backend).toBe("google-sheets");
  });

  it("cancel is offered on storage only when the page allows it", () => {
    const onCancel = vi.fn();
    expect(setup({}, { onCancel }).ctl.canCancel).toBe(true);
    expect(setup().ctl.canCancel).toBe(false);
  });

  it("reports the files as unavailable from the file services", () => {
    const files = fakeFileServices({ available: () => false });
    expect(setup({ files }).ctl.filesAvailable).toBe(false);
  });

  it("switching is read from the options", () => {
    expect(setup({}, { switching: true }).ctl.switching).toBe(true);
    expect(setup().ctl.switching).toBe(false);
  });
});

describe("onboarding controller: create an Excel tracker", () => {
  it("the save dialog opens in the click, before any await, with the trimmed name", () => {
    const { ctl, files } = setup();
    ctl.chooseExcel();
    ctl.chooseNew();
    ctl.form.name = "  Mine  ";
    void ctl.createFile();
    expect(files.pickSave).toHaveBeenCalledWith("Mine");
  });

  it("creates with the picked file, the mode and no Google fields", async () => {
    const files = fakeFileServices({
      pickSave: vi.fn(async () => ({ fileId: "f9", name: "Mine.xlsx" })),
    });
    const { ctl, rpc } = setup({ files });
    ctl.chooseExcel();
    ctl.chooseNew();
    ctl.form.statusMode = "single";
    await ctl.createFile();
    expect(rpc).toHaveBeenCalledWith("tracker.create", {
      type: "excel-file",
      statusMode: "single",
      fileId: "f9",
    });
    expect(ctl.step).toBe("sites");
    expect(ctl.result?.snapshot.backend).toBe("excel-file");
  });

  it("a closed save dialog stays on the form", async () => {
    const { ctl, rpc } = setup();
    ctl.chooseExcel();
    ctl.chooseNew();
    await ctl.createFile();
    expect(ctl.step).toBe("newFile");
    expect(rpc).not.toHaveBeenCalledWith("tracker.create", expect.anything());
  });

  it("pending writes ask first, and Discard reuses the same picked file", async () => {
    const files = fakeFileServices({
      pickSave: vi.fn(async () => ({ fileId: "f9", name: "Mine.xlsx" })),
    });
    let creates = 0;
    const { ctl, rpc } = setup({
      files,
      rpc: async (method: string) => {
        if (method === "tracker.create") {
          creates++;
          if (creates === 1) throw new TrackerError("PendingWrites", "queued");
          return { snapshot: snap(), folderMoveFailed: false };
        }
        if (method === "tracker.load") return snap({ pendingWrites: 2 });
        return snap();
      },
    });
    ctl.chooseExcel();
    ctl.chooseNew();
    await ctl.createFile();
    expect(ctl.step).toBe("discard");
    expect(ctl.discard?.count).toBe(2);
    await ctl.discardAndContinue();
    expect(files.pickSave).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenLastCalledWith("tracker.create", {
      type: "excel-file",
      statusMode: "history",
      fileId: "f9",
      discardPending: true,
    });
    expect(ctl.step).toBe("sites");
  });

  it("replacing a Google Sheet signs out of Google, best effort", async () => {
    const files = fakeFileServices({
      pickSave: vi.fn(async () => ({ fileId: "f9", name: "Mine.xlsx" })),
    });
    const { ctl, signOut } = setup({
      files,
      before: snap({ backend: "google-sheets" }),
    });
    ctl.chooseExcel();
    ctl.chooseNew();
    await ctl.createFile();
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(ctl.step).toBe("sites");
  });

  it("a sign-out failure does not stop the create", async () => {
    const files = fakeFileServices({
      pickSave: vi.fn(async () => ({ fileId: "f9", name: "Mine.xlsx" })),
    });
    const { ctl, signOut } = setup({
      files,
      before: snap({ backend: "google-sheets" }),
    });
    signOut.mockRejectedValueOnce(new Error("offline"));
    ctl.chooseExcel();
    ctl.chooseNew();
    await ctl.createFile();
    expect(ctl.step).toBe("sites");
  });

  it("an Excel tracker that replaces an Excel tracker does not sign out", async () => {
    const files = fakeFileServices({
      pickSave: vi.fn(async () => ({ fileId: "f9", name: "Mine.xlsx" })),
    });
    const { ctl, signOut } = setup({ files, before: snap() });
    ctl.chooseExcel();
    ctl.chooseNew();
    await ctl.createFile();
    expect(signOut).not.toHaveBeenCalled();
  });
});

describe("onboarding controller: open an existing Excel file", () => {
  const picked = (over: Partial<{ fileId: string; name: string }> = {}) => ({
    fileId: "f1",
    name: "Old.xlsx",
    ...over,
  });

  it("the open dialog opens in the click, before any await", () => {
    const { ctl, files } = setup();
    ctl.chooseExcel();
    void ctl.chooseExisting();
    expect(files.pickOpen).toHaveBeenCalledTimes(1);
  });

  it("a closed open dialog returns to the choice and asks for nothing", async () => {
    const { ctl, files } = setup();
    ctl.chooseExcel();
    await ctl.chooseExisting();
    expect(ctl.step).toBe("newOrExisting");
    expect(files.request).not.toHaveBeenCalled();
  });

  it("a tracker file opens at once with its name", async () => {
    const files = fakeFileServices({ pickOpen: vi.fn(async () => picked()) });
    const { ctl, rpc } = setup({ files });
    ctl.chooseExcel();
    await ctl.chooseExisting();
    expect(files.request).toHaveBeenCalledWith("f1");
    expect(rpc).toHaveBeenCalledWith("tracker.inspect", {
      type: "excel-file",
      fileId: "f1",
    });
    expect(rpc).toHaveBeenCalledWith("tracker.open", {
      type: "excel-file",
      fileId: "f1",
      name: "Old.xlsx",
    });
    expect(ctl.step).toBe("sites");
  });

  it("a refused permission shows the access text; Try again asks again for the same file", async () => {
    const files = fakeFileServices({
      pickOpen: vi.fn(async () => picked()),
      request: vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true),
    });
    const { ctl, rpc } = setup({ files });
    ctl.chooseExcel();
    await ctl.chooseExisting();
    expect(ctl.step).toBe("fileRefused");
    expect(ctl.refused).toEqual({
      file: picked(),
      message: `${PRODUCT_NAME} needs to change this file to keep your tracker.`,
      access: true,
    });
    await ctl.tryAgain();
    expect(files.request).toHaveBeenCalledTimes(2);
    expect(files.request).toHaveBeenLastCalledWith("f1");
    expect(rpc).toHaveBeenCalledWith(
      "tracker.open",
      expect.objectContaining({ fileId: "f1" }),
    );
    expect(ctl.step).toBe("sites");
  });

  it("Pick another after a refused permission opens the dialog again", async () => {
    const files = fakeFileServices({
      pickOpen: vi.fn(async () => picked()),
      request: vi.fn(async () => false),
    });
    const { ctl } = setup({ files });
    ctl.chooseExcel();
    await ctl.chooseExisting();
    await ctl.chooseFile();
    expect(files.pickOpen).toHaveBeenCalledTimes(2);
  });

  it("a file that is not a tracker goes to the confirm step; Use this file opens it", async () => {
    const files = fakeFileServices({ pickOpen: vi.fn(async () => picked()) });
    const { ctl, rpc } = setup({
      files,
      rpc: async (method: string) => {
        if (method === "tracker.inspect")
          return preview({ isTracker: false, dataRows: 3 });
        if (method === "tracker.open") return snap();
        return snap();
      },
    });
    ctl.chooseExcel();
    await ctl.chooseExisting();
    expect(ctl.step).toBe("confirmOpen");
    expect(ctl.heading).toBe("Use “Old.xlsx” as your tracker?");
    expect(rpc).not.toHaveBeenCalledWith("tracker.open", expect.anything());
    await ctl.confirmOpen();
    expect(rpc).toHaveBeenCalledWith("tracker.open", {
      type: "excel-file",
      fileId: "f1",
      name: "Old.xlsx",
    });
    expect(ctl.step).toBe("sites");
  });

  it("a password-protected file is refused; Back returns to the choice", async () => {
    const files = fakeFileServices({ pickOpen: vi.fn(async () => picked()) });
    const { ctl } = setup({
      files,
      rpc: async (method: string) => {
        if (method === "tracker.inspect")
          throw new TrackerError("FileProtected", "it has a password");
        return snap();
      },
    });
    ctl.chooseExcel();
    await ctl.chooseExisting();
    expect(ctl.step).toBe("fileRefused");
    expect(ctl.refused?.access).toBe(false);
    expect(ctl.refused?.message).toBe(
      `“Old.xlsx” has a password, so ${PRODUCT_NAME} can't read it. Remove the password in Excel, or pick another file.`,
    );
    ctl.back();
    expect(ctl.step).toBe("newOrExisting");
    expect(ctl.refused).toBeNull();
  });

  it("Pick another on a refused file opens the dialog again", async () => {
    const files = fakeFileServices({ pickOpen: vi.fn(async () => picked()) });
    const { ctl } = setup({
      files,
      rpc: async () => {
        throw new TrackerError("FileUnreadable", "x");
      },
    });
    ctl.chooseExcel();
    await ctl.chooseExisting();
    expect(ctl.step).toBe("fileRefused");
    await ctl.chooseFile();
    expect(files.pickOpen).toHaveBeenCalledTimes(2);
  });

  it("another file error is a normal failure with Try again", async () => {
    const files = fakeFileServices({ pickOpen: vi.fn(async () => picked()) });
    const { ctl } = setup({
      files,
      rpc: async () => {
        throw new TrackerError(
          "FileMissing",
          "it was moved, renamed or deleted",
        );
      },
    });
    ctl.chooseExcel();
    await ctl.chooseExisting();
    expect(ctl.step).toBe("error");
    expect(ctl.error?.backTo).toBe("newOrExisting");
  });

  it("opening a file that replaces a Google Sheet signs out of Google", async () => {
    const files = fakeFileServices({ pickOpen: vi.fn(async () => picked()) });
    const { ctl, signOut } = setup({
      files,
      before: snap({ backend: "google-sheets" }),
    });
    ctl.chooseExcel();
    await ctl.chooseExisting();
    await until(() => ctl.step === "sites");
    expect(signOut).toHaveBeenCalledTimes(1);
  });
});

describe("onboarding controller: a file picked on a computer that has it synced (excel HLD §4)", () => {
  const notHere = (name: string, id: string) =>
    snap({
      source: { id, name },
      error: { code: "FileNotHere", message: "not opened here" },
    });

  it("a file with the synced name opens under the id the config already has", async () => {
    const files = fakeFileServices({
      pickOpen: vi.fn(async () => ({ fileId: "f9", name: "Old.xlsx" })),
    });
    const { ctl, rpc } = setup({
      files,
      before: notHere("Old.xlsx", "f1"),
    });
    ctl.chooseExcel();
    await ctl.chooseExisting();
    expect(files.adopt).toHaveBeenCalledWith("f9", "f1");
    expect(rpc).toHaveBeenCalledWith("tracker.open", {
      type: "excel-file",
      fileId: "f1",
      name: "Old.xlsx",
    });
    expect(ctl.step).toBe("sites");
  });

  it("a file with another name keeps its own id: a switch", async () => {
    const files = fakeFileServices({
      pickOpen: vi.fn(async () => ({ fileId: "f9", name: "Other.xlsx" })),
    });
    const { ctl, rpc } = setup({
      files,
      before: notHere("Old.xlsx", "f1"),
    });
    ctl.chooseExcel();
    await ctl.chooseExisting();
    expect(files.adopt).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith("tracker.open", {
      type: "excel-file",
      fileId: "f9",
      name: "Other.xlsx",
    });
  });

  it("a file that is not reported as not here keeps its own id", async () => {
    const files = fakeFileServices({
      pickOpen: vi.fn(async () => ({ fileId: "f9", name: "Old.xlsx" })),
    });
    const locked = snap({
      source: { id: "f1", name: "Old.xlsx" },
      error: { code: "FileLocked", message: "locked" },
    });
    const { ctl, rpc } = setup({ files, before: locked });
    ctl.chooseExcel();
    await ctl.chooseExisting();
    expect(files.adopt).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith(
      "tracker.open",
      expect.objectContaining({ fileId: "f9" }),
    );
  });
});
