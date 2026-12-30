import { PRODUCT_NAME } from "@/config";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fileProblem, noAccess } from "@/backends/excel/problem";
import { TrackerError } from "@/errors";
import type { FileServices } from "./services";
import { fakeFileServices, fakeServices } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import { withFlows } from "@@/test/helpers/setup-flows";
import { createOnboarding } from "@/ui/onboarding/controller.svelte";
import type { OnboardingOptions } from "@/ui/onboarding/types";

const PREVIEW = {
  tab: "Tracker",
  isTracker: true,
  missingColumns: [],
  missingTabs: [],
  dataRows: 0,
  canEdit: true,
};
const SHEET = {
  backend: "google-sheets",
  name: "My tracker",
  notHere: false,
} as const;

type Rpc = (method: string, params?: unknown) => Promise<unknown>;

function setup(
  o: {
    rpc?: Rpc;
    files?: Partial<FileServices>;
    signOut?: () => Promise<void>;
  } & OnboardingOptions = {},
) {
  const { rpc: answer, files: over, signOut, ...opts } = o;
  const rpc = vi.fn(async (method: string, params?: unknown) => {
    const own = await answer?.(method, params);
    if (own !== undefined) return own;
    if (method === "tracker.inspect") return PREVIEW;
    const snapshot = settingsSnap({ backend: "excel" });
    return method === "tracker.create"
      ? { snapshot, folderMoveFailed: false }
      : snapshot;
  });
  const files = fakeFileServices(over);
  const auth = {
    getToken: vi.fn(async () => "tok"),
    signOut: vi.fn(signOut ?? (async () => {})),
  };
  const ctl = withFlows(
    createOnboarding(fakeServices({ rpc: rpc as never, files, auth }), opts),
  );
  const sent = (method: string) =>
    rpc.mock.calls.filter((c) => c[0] === method).map((c) => c[1]);
  return { ctl, rpc, files, auth, sent };
}

/** Throws `e` from `method` while `on()` holds. */
const failing =
  (method: string, e: Error, on: () => boolean = () => true): Rpc =>
  async (m) => {
    if (m === method && on()) throw e;
    return undefined;
  };

afterEach(() => void vi.restoreAllMocks());

describe("starting", () => {
  it("begins at the storage choice and asks neither Google nor the worker", async () => {
    const { ctl, auth, rpc } = setup();
    expect([ctl.step, ctl.checking]).toEqual(["storage", false]);
    ctl.chooseExcel();
    expect(ctl.step).toBe("excelChoose");
    ctl.excel.chooseNew();
    expect(ctl.step).toBe("excelNew");
    expect(auth.getToken).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("begins at Create or open for a file this computer has never opened", () => {
    const { ctl } = setup({
      start: "excelChoose",
      current: { backend: "excel", name: "Jobs.xlsx", notHere: true },
    });
    expect(ctl.step).toBe("excelChoose");
    expect(ctl.excel.notHere).toBe("Jobs.xlsx");
  });

  it("Back leads step by step to the storage choice", async () => {
    const { ctl } = setup();
    ctl.chooseExcel();
    ctl.excel.chooseNew();
    ctl.back();
    expect(ctl.step).toBe("excelChoose");
    ctl.back();
    expect(ctl.step).toBe("storage");
    await ctl.chooseGoogle();
    expect(ctl.step).toBe("newOrExisting");
    ctl.back();
    expect(ctl.step).toBe("storage");
  });
});

describe("a new file", () => {
  it("proposes the typed name and creates the tracker in the picked file", async () => {
    const { ctl, files, sent, auth } = setup({
      files: {
        pickNew: vi.fn(async () => ({ fileId: "f1", name: "Other.xlsx" })),
      },
    });
    ctl.form.name = "Jobs: 2026";
    ctl.form.statusMode = "single";
    await ctl.excel.create();
    expect(files.pickNew).toHaveBeenCalledWith("Jobs- 2026.xlsx");
    expect(sent("tracker.create")).toEqual([
      {
        type: "excel",
        statusMode: "single",
        title: "Other.xlsx",
        fileId: "f1",
      },
    ]);
    expect(ctl.step).toBe("sites");
    ctl.continueFromSites();
    expect(ctl.step).toBe("done");
    expect(auth.getToken).not.toHaveBeenCalled();
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it("a closed dialog keeps the form and what was typed", async () => {
    const { ctl, rpc } = setup({ files: { pickNew: async () => null } });
    ctl.chooseExcel();
    ctl.excel.chooseNew();
    ctl.form.name = "Mine";
    await ctl.excel.create();
    expect([ctl.step, ctl.form.name, ctl.picking]).toEqual([
      "excelNew",
      "Mine",
      false,
    ]);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("a name with nothing left in it is not ok", () => {
    const { ctl } = setup();
    expect(ctl.excel.nameOk).toBe(true);
    ctl.form.name = " .xlsx";
    expect(ctl.excel.nameOk).toBe(false);
  });

  it("a dialog that fails shows the error step; closing it on Try again returns to the form", async () => {
    const pickNew = vi
      .fn()
      .mockRejectedValueOnce(new Error("SecurityError"))
      .mockResolvedValueOnce(null);
    const { ctl } = setup({ files: { pickNew } });
    await ctl.excel.create();
    expect(ctl.step).toBe("error");
    await ctl.retry();
    expect(ctl.step).toBe("excelNew");
  });

  describe("Try again after a create without an answer", () => {
    /** Create is sent and fails once with `e`; the file then reads as `found`. */
    async function again(e: Error, found: object | Error) {
      let failed = false;
      const t = setup({
        rpc: async (method) => {
          if (method === "tracker.create" && !failed) {
            failed = true;
            throw e;
          }
          if (method !== "tracker.inspect") return undefined;
          if (found instanceof Error) throw found;
          return found;
        },
      });
      await t.ctl.excel.create();
      await t.ctl.retry();
      const { fileId } = t.sent("tracker.create")[0] as { fileId: string };
      return { ...t, fileId };
    }
    const lost = new Error("port closed");

    it("opens the tracker that was made: jobs may be in it already", async () => {
      const t = await again(lost, PREVIEW);
      expect(t.sent("tracker.create")).toHaveLength(1);
      expect(t.sent("tracker.open")).toMatchObject([{ fileId: t.fileId }]);
      expect(t.ctl.step).toBe("sites");
    });

    it.each([
      ["is still empty", fileProblem("Jobs.xlsx", "unreadable")],
      ["holds something else", { ...PREVIEW, isTracker: false }],
    ])("creates it when the file %s", async (_, found) => {
      const t = await again(lost, found);
      expect(t.sent("tracker.create")).toHaveLength(2);
      expect(t.sent("tracker.open")).toEqual([]);
    });

    it("writes nothing while it cannot look", async () => {
      const t = await again(lost, fileProblem("Jobs.xlsx", "locked"));
      expect(t.sent("tracker.create")).toHaveLength(1);
      expect(t.ctl.step).toBe("excelRefused");
    });

    it("does not look when the first try surely wrote nothing", async () => {
      const t = await again(new TrackerError("PendingWrites", "x"), PREVIEW);
      await t.ctl.discardAndContinue();
      expect(t.sent("tracker.inspect")).toEqual([]);
      expect(t.sent("tracker.create")).toHaveLength(2);
    });
  });

  it("a file that is locked is refused with the reason", async () => {
    const { ctl } = setup({
      rpc: failing("tracker.create", fileProblem("Jobs.xlsx", "locked")),
    });
    await ctl.excel.create();
    expect(ctl.step).toBe("excelRefused");
    expect(ctl.refused).toBe(
      "Can't use “Jobs.xlsx”: another program is using it.",
    );
    ctl.back();
    expect(ctl.step).toBe("excelChoose");
  });
});

describe("an existing file", () => {
  it("a tracker opens at once, with its full name", async () => {
    const name = `${"n".repeat(245)}.xlsx`;
    const { ctl, files, sent } = setup({
      files: { pickExisting: vi.fn(async () => ({ fileId: "f2", name })) },
    });
    await ctl.excel.pickExisting();
    expect(files.ask).toHaveBeenCalledWith("f2");
    expect(sent("tracker.inspect")).toEqual([{ type: "excel", fileId: "f2" }]);
    expect(sent("tracker.open")).toEqual([
      { type: "excel", fileId: "f2", name },
    ]);
    expect(ctl.step).toBe("sites");
  });

  it("a closed dialog stays on the choice", async () => {
    const { ctl, rpc, files } = setup({
      files: { pickExisting: vi.fn(async () => null) },
    });
    ctl.chooseExcel();
    await ctl.excel.pickExisting();
    expect(ctl.step).toBe("excelChoose");
    expect(files.ask).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("any other file is previewed and opened only when confirmed", async () => {
    const { ctl, sent } = setup({
      rpc: async (m) =>
        m === "tracker.inspect" ? { ...PREVIEW, isTracker: false } : undefined,
    });
    ctl.chooseExcel();
    await ctl.excel.pickExisting();
    expect(ctl.step).toBe("confirmOpen");
    expect(ctl.heading).toBe("Use “Jobs.xlsx” as your tracker?");
    expect(sent("tracker.open")).toEqual([]);
    await ctl.pickAnother();
    expect(ctl.step).toBe("excelChoose");
    await ctl.excel.pickExisting();
    await ctl.confirmOpen();
    expect(sent("tracker.open")).toEqual([
      { type: "excel", fileId: "old-file", name: "Jobs.xlsx" },
    ]);
  });

  it("without access it says so, asks again on Try again, and only then looks at the file", async () => {
    const ask = vi.fn().mockResolvedValue(false);
    const { ctl, rpc } = setup({ files: { ask } });
    await ctl.excel.pickExisting();
    expect(ctl.step).toBe("excelAccess");
    await ctl.excel.tryAccessAgain();
    expect(ctl.step).toBe("excelAccess");
    expect(rpc).not.toHaveBeenCalled();
    ask.mockResolvedValue(true);
    await ctl.excel.tryAccessAgain();
    expect(ctl.step).toBe("sites");
  });

  it("access lost between two steps is asked for again", async () => {
    let lost = true;
    const { ctl } = setup({
      rpc: failing("tracker.inspect", noAccess("Jobs.xlsx"), () => lost),
    });
    await ctl.excel.pickExisting();
    expect(ctl.step).toBe("excelAccess");
    lost = false;
    await ctl.excel.tryAccessAgain();
    expect(ctl.step).toBe("sites");
  });

  it("a refused file leads to its message; Pick another opens the dialog again", async () => {
    let bad = true;
    const { ctl, sent, files } = setup({
      rpc: failing(
        "tracker.inspect",
        fileProblem("Jobs.xlsx", "unsupported", "a macro"),
        () => bad,
      ),
    });
    await ctl.excel.pickExisting();
    expect(ctl.step).toBe("excelRefused");
    expect(ctl.refused).toBe(
      `“Jobs.xlsx” contains a macro, which ${PRODUCT_NAME} can't keep safely. Pick another file, or create a new tracker.`,
    );
    expect(sent("tracker.open")).toEqual([]);
    bad = false;
    await ctl.excel.pickExisting();
    expect(files.pickExisting).toHaveBeenCalledTimes(2);
    expect(ctl.step).toBe("sites");
  });

  it("any other failure keeps the error step and tries the same file again", async () => {
    let bad = true;
    const { ctl, files } = setup({
      rpc: failing("tracker.inspect", new Error("worker gone"), () => bad),
    });
    await ctl.excel.pickExisting();
    expect(ctl.step).toBe("error");
    expect(ctl.error?.backTo).toBe("excelChoose");
    bad = false;
    await ctl.retry();
    expect(ctl.step).toBe("sites");
    expect(files.pickExisting).toHaveBeenCalledTimes(1);
  });

  it("one dialog at a time", async () => {
    let close = () => {};
    const pickExisting = vi.fn(
      () => new Promise<null>((r) => (close = () => r(null))),
    );
    const { ctl } = setup({ files: { pickExisting } });
    const first = ctl.excel.pickExisting();
    await ctl.excel.pickExisting();
    expect(pickExisting).toHaveBeenCalledTimes(1);
    close();
    await first;
    expect(ctl.picking).toBe(false);
  });
});

describe("switching from Google Sheets", () => {
  it("signs out of Google once the file is connected", async () => {
    const { ctl, auth } = setup({ current: SHEET });
    ctl.chooseExcel();
    expect(auth.signOut).not.toHaveBeenCalled();
    await ctl.excel.create();
    expect(ctl.step).toBe("sites");
    expect(auth.signOut).toHaveBeenCalledTimes(1);
    expect(auth.getToken).not.toHaveBeenCalled();
  });

  it("a failed sign-out is only logged", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { ctl } = setup({
      current: SHEET,
      signOut: async () => {
        throw new Error("offline");
      },
    });
    await ctl.excel.pickExisting();
    await Promise.resolve();
    expect(ctl.step).toBe("sites");
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("a failed switch, and one from another file, leave Google alone", async () => {
    const failed = setup({
      current: SHEET,
      rpc: failing("tracker.create", new Error("x")),
    });
    await failed.ctl.excel.create();
    expect(failed.auth.signOut).not.toHaveBeenCalled();
    const file = setup({
      current: { backend: "excel", name: "Old.xlsx", notHere: false },
    });
    await file.ctl.excel.create();
    expect(file.ctl.step).toBe("sites");
    expect(file.auth.signOut).not.toHaveBeenCalled();
  });

  it("unsaved changes are asked about first; keeping them returns to the choice", async () => {
    const { ctl, sent, auth } = setup({
      current: SHEET,
      rpc: async (m, p) => {
        if (m === "tracker.load") return settingsSnap({ pendingWrites: 2 });
        if (
          m === "tracker.open" &&
          !(p as { discardPending?: boolean }).discardPending
        )
          throw new TrackerError("PendingWrites", "x");
        return undefined;
      },
    });
    await ctl.excel.pickExisting();
    expect(ctl.step).toBe("discard");
    ctl.keepPending();
    expect(ctl.step).toBe("excelChoose");
    expect(auth.signOut).not.toHaveBeenCalled();
    await ctl.excel.pickExisting();
    await ctl.discardAndContinue();
    expect(sent("tracker.open").at(-1)).toMatchObject({ discardPending: true });
    expect(ctl.step).toBe("sites");
    expect(auth.signOut).toHaveBeenCalledTimes(1);
  });
});
