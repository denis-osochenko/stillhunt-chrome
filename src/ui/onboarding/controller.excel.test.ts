import { describe, expect, it, vi } from "vitest";
import { MAX_NAME_LENGTH, PRODUCT_NAME } from "@/config";
import { fileProblem, TrackerError } from "@/errors";
import type { TrackerPreview } from "@/backends/types";
import type { FileServices, PickedFile } from "@/platform/file-access";
import { refusalOf } from "@/tracker/file-problem";
import type { Services } from "@/ui/shared/services";
import { fakeFileServices, fakeServices } from "@@/test/helpers/services";
import { snap, TRACKER_PREVIEW } from "@@/test/helpers/onboarding";
import { until as poll } from "@@/test/helpers/until";
import { createOnboarding } from "./controller.svelte";
import type { OnboardingOptions } from "./types";

const FILE: PickedFile = { fileId: "h1", name: "Jobs.xlsx" };
/** The connection another computer made, as this one hears of it. */
const ELSEWHERE = { id: "synced", name: FILE.name };
const excelSnap = () =>
  snap({ backend: "excel", source: { name: FILE.name, id: FILE.fileId } });
const foreign: TrackerPreview = { ...TRACKER_PREVIEW, isTracker: false };

function answers(over: Record<string, () => unknown> = {}) {
  return vi.fn(async (method: string) => {
    const own = over[method];
    if (own) return own();
    if (method === "tracker.create")
      return { snapshot: excelSnap(), folderMoveFailed: false };
    if (method === "tracker.inspect") return TRACKER_PREVIEW;
    return excelSnap();
  });
}

function setup(
  o: {
    rpc?: ReturnType<typeof answers>;
    files?: Partial<FileServices>;
    opts?: OnboardingOptions;
    signOut?: () => Promise<void>;
  } = {},
) {
  const rpc = o.rpc ?? answers();
  const files = fakeFileServices({
    pickNew: vi.fn(async () => FILE),
    pickExisting: vi.fn(async () => FILE),
    ...o.files,
  });
  const auth = {
    getToken: vi.fn(async () => "tok"),
    signOut: vi.fn(o.signOut ?? (async () => {})),
  };
  const services = fakeServices({
    rpc: rpc as unknown as Services["rpc"],
    files,
    auth,
  });
  const ctl = createOnboarding(services, o.opts);
  const calls = (method: string) =>
    (rpc.mock.calls as unknown[][])
      .filter((c) => c[0] === method)
      .map((c) => c[1]);
  return { ctl, rpc, files, auth, calls };
}

function toChoice(o: Parameters<typeof setup>[0] = {}) {
  const s = setup(o);
  s.ctl.chooseExcel();
  return s;
}

describe("the storage choice", () => {
  it("is the first screen and asks Google nothing", () => {
    const setTitle = vi.fn();
    const { ctl, auth, rpc } = setup({ opts: { setTitle } });
    expect(ctl.step).toBe("storage");
    expect(ctl.checking).toBe(false);
    expect(setTitle).toHaveBeenLastCalledWith(
      `${PRODUCT_NAME} – Where should your tracker live?`,
    );
    expect(auth.getToken).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("Excel file goes to Create or open without Google; Back returns", () => {
    const { ctl, auth } = toChoice();
    expect(ctl.step).toBe("newOrExisting");
    expect(ctl.storage).toBe("excel");
    ctl.back();
    expect(ctl.step).toBe("storage");
    expect(auth.getToken).not.toHaveBeenCalled();
  });

  it("Google Sheets checks the session silently and skips the sign-in when it holds", async () => {
    const { ctl, auth } = setup();
    const done = ctl.chooseGoogle();
    expect(ctl.checking).toBe(true);
    await done;
    expect(auth.getToken).toHaveBeenCalledExactlyOnceWith(false);
    expect(ctl.step).toBe("newOrExisting");
    ctl.back();
    expect(ctl.step).toBe("storage");
  });

  it("Back from sign-in returns to the storage choice", async () => {
    const { ctl, auth } = setup();
    auth.getToken.mockRejectedValue(new TrackerError("AuthExpired", "x"));
    await ctl.chooseGoogle();
    expect(ctl.step).toBe("signIn");
    ctl.back();
    expect(ctl.step).toBe("storage");
  });
});

describe("a new Excel tracker", () => {
  it("picks the place under a safe name, then creates into that file", async () => {
    const { ctl, files, calls, auth } = toChoice();
    ctl.chooseNew();
    expect(ctl.step).toBe("newFile");
    expect(ctl.heading).toBe("New tracker");
    ctl.form.name = ' a\\b/c:d*e?f"g<h>i|j ';
    ctl.form.statusMode = "single";
    const done = ctl.chooseWhereToSave();
    // Called at once: a picker needs the click.
    expect(files.pickNew).toHaveBeenCalledExactlyOnceWith(
      "a-b-c-d-e-f-g-h-i-j.xlsx",
    );
    await done;
    expect(calls("tracker.create")).toEqual([
      {
        type: "excel",
        fileId: "h1",
        title: "Jobs.xlsx",
        statusMode: "single",
      },
    ]);
    expect(ctl.step).toBe("sites");
    expect(auth.getToken).not.toHaveBeenCalled();
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it("caps the title it sends", async () => {
    const long = { fileId: "h1", name: `${"n".repeat(300)}.xlsx` };
    const { ctl, calls } = toChoice({
      files: { pickNew: vi.fn(async () => long) },
    });
    ctl.chooseNew();
    await ctl.chooseWhereToSave();
    expect(calls("tracker.create")[0]).toMatchObject({
      title: long.name.slice(0, MAX_NAME_LENGTH),
    });
  });

  it("a closed dialog returns to the form; a blank name opens none", async () => {
    const pickNew = vi.fn(async () => null);
    const { ctl, rpc } = toChoice({ files: { pickNew } });
    ctl.chooseNew();
    await ctl.chooseWhereToSave();
    expect(ctl.step).toBe("newFile");
    expect(ctl.picking).toBe(false);
    ctl.form.name = " ";
    await ctl.chooseWhereToSave();
    expect(pickNew).toHaveBeenCalledTimes(1);
    expect(rpc).not.toHaveBeenCalled();
    ctl.back();
    expect(ctl.step).toBe("newOrExisting");
  });

  it("opens one dialog at a time", async () => {
    const pickNew = vi.fn(async () => null);
    const { ctl } = toChoice({ files: { pickNew } });
    ctl.chooseNew();
    const first = ctl.chooseWhereToSave();
    await ctl.chooseWhereToSave();
    await first;
    expect(pickNew).toHaveBeenCalledTimes(1);
  });

  it("Try again after a failed create writes to the file already picked", async () => {
    let failures = 1;
    const rpc = answers({
      "tracker.create": () => {
        if (failures-- > 0) throw fileProblem("busy");
        return { snapshot: excelSnap(), folderMoveFailed: false };
      },
    });
    const { ctl, files, calls } = toChoice({ rpc });
    ctl.chooseNew();
    await ctl.chooseWhereToSave();
    expect(ctl.step).toBe("error");
    expect(ctl.error?.copy.message).toBe(
      "Can't use “Jobs.xlsx”: another program is using it.",
    );
    await ctl.retry();
    expect(ctl.step).toBe("sites");
    expect(files.pickNew).toHaveBeenCalledTimes(1);
    expect(calls("tracker.create")).toHaveLength(2);
    expect(calls("tracker.create")[1]).toEqual(calls("tracker.create")[0]);
  });

  it("Back after a failed create returns to the form", async () => {
    const rpc = answers({
      "tracker.create": () => {
        throw fileProblem("unwritable");
      },
    });
    const { ctl } = toChoice({ rpc });
    ctl.chooseNew();
    await ctl.chooseWhereToSave();
    ctl.back();
    expect(ctl.step).toBe("newFile");
  });

  it("asks before discarding waiting changes, then creates into the same file", async () => {
    const rpc = answers();
    rpc.mockImplementation(async (method: string, p?: unknown) => {
      if (method === "tracker.load") return snap({ pendingWrites: 2 });
      if (!(p as { discardPending?: boolean }).discardPending)
        throw new TrackerError("PendingWrites", "p");
      return { snapshot: excelSnap(), folderMoveFailed: false };
    });
    const { ctl, calls } = toChoice({ rpc });
    ctl.chooseNew();
    await ctl.chooseWhereToSave();
    expect(ctl.step).toBe("discard");
    await ctl.discardAndContinue();
    expect(ctl.step).toBe("sites");
    expect(calls("tracker.create")[1]).toMatchObject({
      fileId: "h1",
      discardPending: true,
    });
  });
});

describe("opening an Excel file", () => {
  it("opens a tracker at once, asking for access first", async () => {
    const order: string[] = [];
    const rpc = answers({
      "tracker.open": () => {
        order.push("open");
        return excelSnap();
      },
    });
    const allow = vi.fn(async () => {
      order.push("allow");
      return true;
    });
    const { ctl, files, calls } = toChoice({ rpc, files: { allow } });
    const done = ctl.chooseExisting();
    expect(files.pickExisting).toHaveBeenCalledTimes(1);
    await done;
    expect(order).toEqual(["allow", "open"]);
    expect(allow).toHaveBeenCalledWith("h1");
    expect(calls("tracker.inspect")).toEqual([{ type: "excel", fileId: "h1" }]);
    expect(calls("tracker.open")).toEqual([
      { type: "excel", fileId: "h1", name: "Jobs.xlsx" },
    ]);
    expect(ctl.step).toBe("sites");
  });

  it("a closed dialog stays on the choice", async () => {
    const { ctl, rpc } = toChoice({
      files: { pickExisting: vi.fn(async () => null) },
    });
    await ctl.chooseExisting();
    expect(ctl.step).toBe("newOrExisting");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("previews another file and writes nothing before Use this file", async () => {
    const rpc = answers({ "tracker.inspect": () => foreign });
    const { ctl, files, calls } = toChoice({ rpc });
    await ctl.chooseExisting();
    expect(ctl.step).toBe("confirmOpen");
    expect(files.allow).not.toHaveBeenCalled();
    expect(calls("tracker.open")).toEqual([]);
    const done = ctl.confirmOpen();
    expect(files.allow).toHaveBeenCalledWith("h1");
    await done;
    expect(calls("tracker.open")).toHaveLength(1);
    expect(ctl.step).toBe("sites");
  });

  it("Pick another opens the dialog again; closing it keeps the screen", async () => {
    const pickExisting = vi
      .fn()
      .mockResolvedValueOnce(FILE)
      .mockResolvedValueOnce(null);
    const rpc = answers({ "tracker.inspect": () => foreign });
    const { ctl } = toChoice({ rpc, files: { pickExisting } });
    await ctl.chooseExisting();
    await ctl.pickAnother();
    expect(pickExisting).toHaveBeenCalledTimes(2);
    expect(ctl.step).toBe("confirmOpen");
  });

  it.each([
    ["refused", async () => false],
    [
      "not asked",
      async () => {
        throw new Error("User activation is required");
      },
    ],
  ])("access %s: says so, and Try again asks again", async (_, first) => {
    const allow = vi.fn(async () => true).mockImplementationOnce(first);
    const { ctl, calls } = toChoice({ files: { allow } });
    await ctl.chooseExisting();
    expect(ctl.step).toBe("filePermission");
    expect(calls("tracker.open")).toEqual([]);
    const done = ctl.allowAgain();
    expect(allow).toHaveBeenCalledTimes(2);
    await done;
    expect(ctl.step).toBe("sites");
  });

  it("an open that lost access asks for it again", async () => {
    const rpc = answers({
      "tracker.open": () => {
        throw new TrackerError("FileAccess", "x");
      },
    });
    const { ctl } = toChoice({ rpc });
    await ctl.chooseExisting();
    expect(ctl.step).toBe("filePermission");
  });

  it.each(["password", "unreadable", "unkept"] as const)(
    "refuses a %s file with its message",
    async (kind) => {
      for (const failing of ["tracker.inspect", "tracker.open"]) {
        const rpc = answers({
          [failing]: () => {
            throw fileProblem(kind, "a digital signature");
          },
        });
        const { ctl } = toChoice({ rpc });
        await ctl.chooseExisting();
        expect(ctl.step).toBe("fileRefused");
        expect(ctl.refusal).toBe(
          refusalOf("Jobs.xlsx", { kind, what: "a digital signature" }),
        );
        ctl.back();
        expect(ctl.step).toBe("newOrExisting");
      }
    },
  );

  it("an open that fails for a passing reason offers Try again on the same file", async () => {
    let failures = 1;
    const rpc = answers({
      "tracker.open": () => {
        if (failures-- > 0) throw fileProblem("busy");
        return excelSnap();
      },
    });
    const { ctl, files } = toChoice({ rpc });
    await ctl.chooseExisting();
    expect(ctl.step).toBe("error");
    await ctl.retry();
    expect(ctl.step).toBe("sites");
    expect(files.pickExisting).toHaveBeenCalledTimes(1);
  });
});

describe("switching and another computer", () => {
  const switching = { from: "google-sheets" as const };

  it("finishing a switch from Google Sheets to Excel signs out", async () => {
    for (const create of [true, false]) {
      const { ctl, auth, calls } = toChoice({ opts: { switching } });
      expect(ctl.switching).toBe(true);
      if (create) {
        ctl.chooseNew();
        await ctl.chooseWhereToSave();
      } else await ctl.chooseExisting();
      await poll(() => expect(calls("auth.changed")).toHaveLength(1));
      expect(auth.signOut).toHaveBeenCalledTimes(1);
      expect(calls("auth.changed")).toEqual([{ signedIn: false }]);
    }
  });

  it("a failing sign-out does not spoil the switch", async () => {
    const { ctl, calls } = toChoice({
      opts: { switching },
      signOut: async () => {
        throw new Error("offline");
      },
    });
    await ctl.chooseExisting();
    await poll(() => expect(calls("auth.changed")).toHaveLength(1));
    expect(ctl.step).toBe("sites");
    expect(ctl.error).toBeNull();
  });

  it("does not sign out after a switch from Excel, or after a failure", async () => {
    const a = toChoice({ opts: { switching: { from: "excel" } } });
    await a.ctl.chooseExisting();
    const rpc = answers({
      "tracker.open": () => {
        throw fileProblem("busy");
      },
    });
    const b = toChoice({ rpc, opts: { switching } });
    await b.ctl.chooseExisting();
    expect(a.auth.signOut).not.toHaveBeenCalled();
    expect(b.auth.signOut).not.toHaveBeenCalled();
  });

  it("a tracker on another computer starts at Create or open", () => {
    const { ctl, auth } = setup({ opts: { elsewhere: ELSEWHERE } });
    expect(ctl.step).toBe("newOrExisting");
    expect(ctl.storage).toBe("excel");
    expect(ctl.elsewhere).toBe("Jobs.xlsx");
    expect(auth.getToken).not.toHaveBeenCalled();
    ctl.back();
    expect(ctl.step).toBe("storage");
  });

  it("opening that file keeps the connection's id, so the other computer stays connected", async () => {
    const { ctl, files, calls } = setup({ opts: { elsewhere: ELSEWHERE } });
    await ctl.chooseExisting();
    expect(calls("tracker.inspect")).toEqual([{ type: "excel", fileId: "h1" }]);
    expect(files.keepAs).toHaveBeenCalledWith("h1", "synced");
    expect(calls("tracker.open")).toEqual([
      { type: "excel", fileId: "synced", name: "Jobs.xlsx" },
    ]);
    expect(ctl.step).toBe("sites");
  });

  it("another file, or a new one, is another tracker with its own id", async () => {
    const elsewhere = { id: "synced", name: "Other.xlsx" };
    const a = setup({ opts: { elsewhere } });
    await a.ctl.chooseExisting();
    expect(a.calls("tracker.open")).toMatchObject([{ fileId: "h1" }]);
    const b = setup({ opts: { elsewhere: ELSEWHERE } });
    b.ctl.chooseNew();
    await b.ctl.chooseWhereToSave();
    expect(b.calls("tracker.create")).toMatchObject([{ fileId: "h1" }]);
    expect(a.files.keepAs).not.toHaveBeenCalled();
    expect(b.files.keepAs).not.toHaveBeenCalled();
  });

  it("goes to Create or open when that tracker is only heard of later, and never interrupts", async () => {
    const early = setup();
    expect(early.ctl.step).toBe("storage");
    early.ctl.foundElsewhere(ELSEWHERE);
    expect(early.ctl.step).toBe("newOrExisting");
    expect(early.ctl.elsewhere).toBe("Jobs.xlsx");
    const late = toChoice();
    await late.ctl.chooseExisting();
    late.ctl.foundElsewhere(ELSEWHERE);
    expect(late.ctl.step).toBe("sites");
  });
});
