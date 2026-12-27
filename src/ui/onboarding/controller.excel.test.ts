import { PRODUCT_NAME } from "@/config";
import { describe, expect, it, vi } from "vitest";
import { TrackerError, type TrackerErrorCode } from "@/errors";
import type { TrackerPreview } from "@/backends/types";
import { trackerTitle } from "@/tracker/title";
import type { TrackerFiles } from "@/platform/tracker-file";
import type { Services } from "@/ui/shared/services";
import { snap, TRACKER_PREVIEW } from "@@/test/helpers/onboarding";
import { fakeFiles, fakeSiteServices } from "@@/test/helpers/services";
import { until as poll } from "@@/test/helpers/until";
import { createOnboarding } from "./controller.svelte";
import type { CurrentTracker } from "./types";

const PICKED = { fileId: "new-id", name: "Jobs.xlsx" };
const excelSnap = () =>
  snap({ backend: "excel", source: { id: "new-id", name: "Jobs.xlsx" } });
const GOOGLE: CurrentTracker = {
  type: "google-sheets",
  id: "s1",
  name: "Old",
};
const EXCEL: CurrentTracker = { type: "excel", id: "x1", name: "Jobs.xlsx" };

const answers =
  (preview: Partial<TrackerPreview> = {}) =>
  async (method: string) =>
    method === "tracker.create"
      ? { snapshot: excelSnap(), folderMoveFailed: false }
      : method === "tracker.inspect"
        ? { ...TRACKER_PREVIEW, ...preview }
        : excelSnap();

function setup(
  over: {
    files?: Partial<TrackerFiles>;
    rpc?: ReturnType<typeof vi.fn>;
    current?: CurrentTracker;
    signOut?: () => Promise<void>;
    preview?: Partial<TrackerPreview>;
  } = {},
) {
  const files = fakeFiles({
    pickNew: vi.fn(async () => PICKED),
    pickExisting: vi.fn(async () => PICKED),
    ...over.files,
  });
  const rpc = over.rpc ?? vi.fn(answers(over.preview));
  const auth = {
    getToken: vi.fn(async () => "tok"),
    signOut: vi.fn(over.signOut ?? (async () => {})),
  };
  const pick = { spreadsheet: vi.fn(), folder: vi.fn() };
  const services = {
    rpc,
    auth,
    pick,
    files,
    sites: fakeSiteServices(),
  } as unknown as Services;
  const ctl = createOnboarding(services, { current: over.current });
  return { ctl, files, rpc, auth, pick };
}

const until = (f: () => boolean) => poll(() => expect(f()).toBe(true));
const calls = (rpc: ReturnType<typeof vi.fn>, method: string) =>
  rpc.mock.calls.filter((c) => c[0] === method).map((c) => c[1]);
const failWith = (method: string, code: TrackerErrorCode, message: string) =>
  vi.fn(async (m: string) => {
    if (m === method) throw new TrackerError(code, message);
    return answers()(m);
  });

describe("storage choice", () => {
  it("is the first step and asks Google nothing", async () => {
    const { ctl, auth, rpc } = setup();
    expect(ctl.step).toBe("storage");
    expect(ctl.heading).toBe("Where should your tracker live?");
    await poll(() => {});
    expect(auth.getToken).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("looks at the Google sign-in only after Google Sheets is chosen", async () => {
    const { ctl, auth } = setup();
    ctl.chooseSheets();
    ctl.chooseSheets();
    await until(() => ctl.step === "newOrExisting");
    expect(auth.getToken).toHaveBeenCalledTimes(1);
    expect(auth.getToken).toHaveBeenCalledWith(false);
  });

  it("Back leads from the Google steps to the storage choice", async () => {
    const { ctl } = setup();
    ctl.chooseSheets();
    await until(() => ctl.step === "newOrExisting");
    ctl.back();
    expect(ctl.step).toBe("storage");
  });

  it("does not choose Excel in a browser that cannot open files", () => {
    const { ctl } = setup({ files: { supported: () => false } });
    expect(ctl.excel.supported).toBe(false);
    ctl.excel.choose();
    expect(ctl.step).toBe("storage");
  });

  it("Back returns from create-or-open to the choice", () => {
    const { ctl } = setup();
    ctl.excel.choose();
    expect(ctl.step).toBe("excelChoice");
    ctl.excel.createForm();
    expect(ctl.step).toBe("excelNew");
    ctl.back();
    expect(ctl.step).toBe("excelChoice");
    ctl.back();
    expect(ctl.step).toBe("storage");
  });

  it("starts at create or open for a file of another computer", () => {
    const { ctl } = setup({ current: { ...EXCEL, elsewhere: true } });
    expect(ctl.step).toBe("excelChoice");
    ctl.back();
    expect(ctl.step).toBe("storage");
  });

  it("learns of a file of another computer later, but not over what set-up has connected", async () => {
    const far = { ...EXCEL, elsewhere: true };
    const { ctl, files } = setup();
    ctl.excel.choose();
    ctl.excel.createForm();
    ctl.found(far);
    expect(ctl.step).toBe("excelNew"); // the user is in the middle of something
    ctl.back();
    await ctl.excel.openExisting();
    expect(files.pickExisting).toHaveBeenCalledWith({
      id: "x1",
      name: "Jobs.xlsx",
    });
    expect(ctl.step).toBe("sites");
    ctl.found({ ...far, id: "x2" });
    expect(ctl.step).toBe("sites");
    expect(ctl.current?.id).toBe("x1");
  });

  it("the whole Excel path makes no Google call", async () => {
    const { ctl, auth, pick, rpc } = setup();
    ctl.excel.choose();
    ctl.excel.createForm();
    await ctl.excel.createNew();
    ctl.continueFromSites();
    expect(ctl.step).toBe("done");
    expect(auth.getToken).not.toHaveBeenCalled();
    expect(auth.signOut).not.toHaveBeenCalled();
    expect(pick.spreadsheet).not.toHaveBeenCalled();
    expect(calls(rpc, "auth.changed")).toEqual([]);
  });
});

describe("new Excel tracker", () => {
  const form = (s: ReturnType<typeof setup>) => {
    s.ctl.excel.choose();
    s.ctl.excel.createForm();
    return s;
  };

  it("opens the save dialog at once with the default name", async () => {
    const { ctl, files } = form(setup());
    const done = ctl.excel.createNew();
    expect(files.pickNew).toHaveBeenCalledWith(
      `${trackerTitle(new Date())}.xlsx`,
    );
    await done;
  });

  it("creates in the picked file, named after it", async () => {
    const { ctl, files, rpc } = form(setup());
    ctl.form.fileName = "  Search.XLSX ";
    ctl.form.statusMode = "single";
    await ctl.excel.createNew();
    expect(files.pickNew).toHaveBeenCalledWith("Search.xlsx");
    expect(calls(rpc, "tracker.create")).toEqual([
      {
        type: "excel",
        statusMode: "single",
        title: "Jobs.xlsx",
        fileId: "new-id",
      },
    ]);
    expect(ctl.step).toBe("sites");
  });

  it("does nothing for a blank name", async () => {
    const { ctl, files } = form(setup());
    ctl.form.fileName = "  ";
    await ctl.excel.createNew();
    expect(files.pickNew).not.toHaveBeenCalled();
  });

  it("a closed dialog stays on the form with the typed name", async () => {
    const { ctl, rpc } = form(
      setup({ files: { pickNew: vi.fn(async () => null) } }),
    );
    ctl.form.fileName = "Mine";
    await ctl.excel.createNew();
    expect(ctl.step).toBe("excelNew");
    expect(ctl.form.fileName).toBe("Mine");
    expect(rpc).not.toHaveBeenCalled();
    expect(ctl.picking).toBe(false);
  });

  it("opens one dialog for two clicks", async () => {
    const { ctl, files, rpc } = form(setup());
    await Promise.all([ctl.excel.createNew(), ctl.excel.createNew()]);
    expect(files.pickNew).toHaveBeenCalledTimes(1);
    expect(calls(rpc, "tracker.create")).toHaveLength(1);
  });

  it("shows an unexpected dialog error; Try again opens it again", async () => {
    const pickNew = vi
      .fn()
      .mockRejectedValueOnce(new Error("broken dialog"))
      .mockResolvedValue(null);
    const { ctl } = form(setup({ files: { pickNew } }));
    await ctl.excel.createNew();
    expect(ctl.step).toBe("error");
    expect(ctl.error?.copy.detail).toBe("broken dialog");
    await ctl.retry();
    expect(pickNew).toHaveBeenCalledTimes(2);
    expect(ctl.step).toBe("excelNew");
  });

  it("Try again after a failed create fills the same file, with no new dialog", async () => {
    let n = 0;
    const rpc = vi.fn(async (m: string) => {
      if (m === "tracker.create" && n++ === 0)
        throw new TrackerError("FileBusy", "another program is using it");
      return answers()(m);
    });
    const { ctl, files } = form(setup({ rpc }));
    await ctl.excel.createNew();
    expect(ctl.error?.copy.message).toBe(
      "Can't use “Jobs.xlsx”: another program is using it.",
    );
    await ctl.retry();
    expect(files.pickNew).toHaveBeenCalledTimes(1);
    expect(files.request).toHaveBeenCalledWith("new-id");
    const sent = calls(rpc, "tracker.create");
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
    expect(ctl.step).toBe("sites");
  });

  it("asks before dropping pending Google changes, then creates", async () => {
    const rpc = vi.fn(async (m: string, p?: unknown) => {
      if (m === "tracker.load") return snap({ pendingWrites: 2 });
      if (!(p as { discardPending?: boolean }).discardPending)
        throw new TrackerError("PendingWrites", "pending");
      return answers()(m);
    });
    const { ctl } = form(setup({ rpc, current: GOOGLE }));
    await ctl.excel.createNew();
    expect(ctl.step).toBe("discard");
    ctl.keepPending();
    expect(ctl.step).toBe("excelNew");
    await ctl.excel.createNew();
    await ctl.discardAndContinue();
    expect(ctl.step).toBe("sites");
  });
});

describe("existing Excel file", () => {
  const choose = (s: ReturnType<typeof setup>) => {
    s.ctl.excel.choose();
    return s;
  };

  it("opens the dialog at once; a closed one changes nothing", async () => {
    const pickExisting = vi.fn(async () => null);
    const { ctl, rpc } = choose(setup({ files: { pickExisting } }));
    const done = ctl.excel.openExisting();
    expect(pickExisting).toHaveBeenCalledWith(undefined);
    await done;
    expect(ctl.step).toBe("excelChoice");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("tells the dialog which Excel tracker is connected and passes keepId on", async () => {
    const pickExisting = vi.fn(async () => ({ ...PICKED, keepId: "x1" }));
    const { ctl, rpc } = choose(
      setup({ current: EXCEL, files: { pickExisting } }),
    );
    await ctl.excel.openExisting();
    expect(pickExisting).toHaveBeenCalledWith({ id: "x1", name: "Jobs.xlsx" });
    expect(calls(rpc, "tracker.open")).toEqual([
      { type: "excel", fileId: "new-id", name: "Jobs.xlsx", keepId: "x1" },
    ]);
  });

  it("inspects, asks for access, then opens a tracker", async () => {
    const order: string[] = [];
    const rpc = vi.fn(async (m: string) => {
      order.push(m);
      return answers()(m);
    });
    const request = vi.fn(async () => {
      order.push("request");
      return true;
    });
    const { ctl } = choose(setup({ rpc, files: { request } }));
    await ctl.excel.openExisting();
    expect(order).toEqual(["tracker.inspect", "request", "tracker.open"]);
    expect(calls(rpc, "tracker.inspect")).toEqual([
      { type: "excel", fileId: "new-id" },
    ]);
    expect(ctl.step).toBe("sites");
  });

  it("refused access writes nothing; Try again asks at once and opens", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValue(true);
    const { ctl, rpc } = choose(setup({ files: { request } }));
    await ctl.excel.openExisting();
    expect(ctl.step).toBe("accessRefused");
    expect(calls(rpc, "tracker.open")).toEqual([]);
    const again = ctl.excel.allow();
    expect(request).toHaveBeenCalledTimes(2);
    await again;
    expect(calls(rpc, "tracker.open")).toHaveLength(1);
    expect(ctl.step).toBe("sites");
  });

  it("previews a file that is not a tracker; nothing is written before Use this file", async () => {
    const { ctl, files, rpc } = choose(
      setup({ preview: { isTracker: false } }),
    );
    await ctl.excel.openExisting();
    expect(ctl.step).toBe("confirmOpen");
    expect(files.request).not.toHaveBeenCalled();
    expect(calls(rpc, "tracker.open")).toEqual([]);
    const done = ctl.confirmOpen();
    expect(files.request).toHaveBeenCalledWith("new-id");
    await done;
    expect(calls(rpc, "tracker.open")).toHaveLength(1);
  });

  it("Pick another on the preview returns to the choice", async () => {
    const { ctl } = choose(setup({ preview: { isTracker: false } }));
    await ctl.excel.openExisting();
    await ctl.pickAnother();
    expect(ctl.step).toBe("excelChoice");
  });

  it.each([
    [
      "FilePassword",
      "it has a password",
      `“Jobs.xlsx” has a password, so ${PRODUCT_NAME} can't read it. Remove the password in Excel, or pick another file.`,
    ],
    [
      "FileUnreadable",
      "it isn't a readable Excel file",
      `“Jobs.xlsx” isn't an Excel file ${PRODUCT_NAME} can read. In Excel, save it as .xlsx and try again.`,
    ],
    [
      "FileUnsupported",
      `it contains a pivot table in the job tab, which ${PRODUCT_NAME} can't keep safely`,
      `“Jobs.xlsx” contains a pivot table in the job tab, which ${PRODUCT_NAME} can't keep safely. Pick another file, or create a new tracker.`,
    ],
  ] as const)("refuses %s with its message", async (code, clause, text) => {
    const rpc = failWith("tracker.inspect", code, clause);
    const { ctl, files } = choose(setup({ rpc }));
    await ctl.excel.openExisting();
    expect(ctl.error?.copy.message).toBe(text);
    expect(files.request).not.toHaveBeenCalled();
    expect(calls(rpc, "tracker.open")).toEqual([]);
    ctl.back();
    expect(ctl.step).toBe("excelChoice");
  });

  it("Try again after a failed open asks for access and opens the same file", async () => {
    let n = 0;
    const rpc = vi.fn(async (m: string) => {
      if (m === "tracker.open" && n++ === 0)
        throw new TrackerError("FileNotWritable", "it can't be changed");
      return answers()(m);
    });
    const { ctl, files } = choose(setup({ rpc }));
    await ctl.excel.openExisting();
    await ctl.retry();
    expect(files.pickExisting).toHaveBeenCalledTimes(1);
    expect(files.request).toHaveBeenCalledTimes(2);
    expect(ctl.step).toBe("sites");
  });
});

describe("Google sign-out after a switch", () => {
  const openExcel = async (current?: CurrentTracker) => {
    const s = setup({ current });
    s.ctl.excel.choose();
    await s.ctl.excel.openExisting();
    return s;
  };

  it("signs out after a switch from Google Sheets to Excel", async () => {
    const { auth } = await openExcel(GOOGLE);
    expect(auth.signOut).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, EXCEL])("does not sign out from %j", async (current) => {
    const { auth } = await openExcel(current);
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it("does not sign out when the switch failed", async () => {
    const rpc = failWith("tracker.create", "FileBusy", "x");
    const { ctl, auth } = setup({ rpc, current: GOOGLE });
    ctl.excel.choose();
    await ctl.excel.createNew();
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it("a failed sign-out does not break set-up", async () => {
    const { ctl, auth } = setup({
      current: GOOGLE,
      signOut: async () => {
        throw new Error("offline");
      },
    });
    ctl.excel.choose();
    await ctl.excel.createNew();
    expect(auth.signOut).toHaveBeenCalled();
    expect(ctl.step).toBe("sites");
  });
});
