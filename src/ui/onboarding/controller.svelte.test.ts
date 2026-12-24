import { describe, expect, it, vi } from "vitest";
import { MAX_NAME_LENGTH } from "@/config";
import { TrackerError } from "@/errors";
import type { TrackerPreview } from "@/backends/types";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { SiteServices } from "@/ui/shared/site-access";
import type { Services } from "@/ui/shared/services";
import { until as poll } from "@@/test/helpers/until";
import { fakeFiles, fakeSiteServices } from "@@/test/helpers/services";
import { createOnboarding } from "./controller.svelte";

function snap(over: Partial<TrackerSnapshot> = {}): TrackerSnapshot {
  return {
    backend: "google-sheets",
    source: { name: "Job tracker", id: "sheet123" },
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

function preview(over: Partial<TrackerPreview> = {}): TrackerPreview {
  return {
    tab: "Tracker",
    isTracker: true,
    missingColumns: [],
    missingTabs: [],
    dataRows: 0,
    canEdit: true,
    ...over,
  };
}

type Fakes = {
  sites: SiteServices;
  rpc: ReturnType<typeof vi.fn>;
  getToken: ReturnType<typeof vi.fn>;
  spreadsheet: ReturnType<typeof vi.fn>;
  folder: ReturnType<typeof vi.fn>;
  signOut: ReturnType<typeof vi.fn>;
  files: Services["files"];
};

function setup(
  over: Partial<Fakes> = {},
  opts: Parameters<typeof createOnboarding>[1] = {},
) {
  const fakes: Fakes = {
    rpc:
      over.rpc ??
      vi.fn(async (method: string) =>
        method === "tracker.create"
          ? { snapshot: snap(), folderMoveFailed: false }
          : method === "tracker.inspect"
            ? preview()
            : method === "tracker.storage"
              ? null
              : snap(),
      ),
    sites: over.sites ?? fakeSiteServices(),
    getToken: over.getToken ?? vi.fn(async () => "tok"),
    spreadsheet: over.spreadsheet ?? vi.fn(),
    folder: over.folder ?? vi.fn(),
    signOut: over.signOut ?? vi.fn(async () => {}),
    files: fakeFiles(over.files),
  };
  const services = {
    rpc: fakes.rpc,
    auth: { getToken: fakes.getToken, signOut: fakes.signOut },
    pick: { spreadsheet: fakes.spreadsheet, folder: fakes.folder },
    files: fakes.files,
    snapshots: { read: vi.fn(), subscribe: vi.fn() },
    sites: fakes.sites,
  } as unknown as Services;
  const ctl = createOnboarding(services, opts);
  return { ctl, ...fakes };
}

const settle = () => poll(() => {});
const until = (f: () => boolean) => poll(() => expect(f()).toBe(true));

/** Past the storage step and the Google card's silent check: the choice step. */
async function toChoice(over: Partial<Fakes> = {}, opts = {}) {
  const s = setup(over, opts);
  await settle();
  expect(s.ctl.step).toBe("storage");
  await s.ctl.pickGoogle();
  return s;
}

describe("onboarding controller", () => {
  it("starts on the storage choice; the Google card's silent check skips sign-in", async () => {
    const { ctl, getToken, rpc } = setup();
    await settle();
    expect(ctl.step).toBe("storage");
    expect(rpc).toHaveBeenCalledWith("tracker.storage", undefined);
    expect(getToken).not.toHaveBeenCalled();
    await ctl.pickGoogle();
    expect(getToken).toHaveBeenCalledWith(false);
    expect(ctl.step).toBe("newOrExisting");
  });

  it("stays on signIn when the silent check fails", async () => {
    const { ctl } = setup({
      getToken: vi.fn(async () => Promise.reject(new Error("boom"))),
    });
    await settle();
    await ctl.pickGoogle();
    expect(ctl.step).toBe("signIn");
    expect(ctl.error).toBeNull();
  });

  it("signIn: interactive token, auth.changed, then the choice", async () => {
    let signedIn = false;
    const getToken = vi.fn(async (i: boolean) => {
      if (i) return ((signedIn = true), "tok");
      if (!signedIn) throw new TrackerError("AuthExpired", "Signed out");
      return "tok";
    });
    const { ctl, rpc } = setup({ getToken });
    await settle();
    await ctl.pickGoogle(); // the silent check fails: the sign-in step
    await ctl.signIn();
    expect(getToken).toHaveBeenCalledWith(true);
    expect(rpc).toHaveBeenCalledWith("auth.changed", { signedIn: true });
    expect(ctl.step).toBe("newOrExisting");
  });

  it("a cancelled sign-in stays put without an error", async () => {
    const { ctl, rpc } = setup({
      getToken: vi.fn(async (i: boolean) => {
        throw new TrackerError(i ? "SignInCancelled" : "AuthExpired", "x");
      }),
    });
    await settle();
    await ctl.pickGoogle(); // the silent check fails: the sign-in step
    await ctl.signIn();
    expect(ctl.step).toBe("signIn");
    expect(ctl.error).toBeNull();
    expect(ctl.signingIn).toBe(false);
    expect(rpc).not.toHaveBeenCalledWith("auth.changed", expect.anything());
  });

  it("a sign-in failure shows friendly copy; Back returns to signIn and Try again signs in", async () => {
    let failures = 2;
    const getToken = vi.fn(async (i: boolean) => {
      if (!i) throw new TrackerError("AuthExpired", "raw");
      if (failures-- > 0) throw new TrackerError("Offline", "raw");
      return "tok";
    });
    const { ctl } = setup({ getToken });
    await settle();
    await ctl.pickGoogle();
    await ctl.signIn();
    expect(ctl.step).toBe("error");
    expect(ctl.error?.copy.message).toMatch(/Can't reach Google/);
    ctl.back();
    expect(ctl.step).toBe("signIn");
    await ctl.signIn();
    expect(ctl.step).toBe("error");
    await ctl.retry();
    expect(ctl.step).toBe("newOrExisting");
  });

  it("chooseNew goes to statusMode with the defaults; back returns", async () => {
    const { ctl } = await toChoice();
    ctl.chooseNew();
    expect(ctl.step).toBe("statusMode");
    expect(ctl.form.statusMode).toBe("history");
    expect(ctl.form.folder).toBeNull();
    expect(ctl.form.name.trim()).not.toBe("");
    ctl.back();
    expect(ctl.step).toBe("newOrExisting");
  });

  it("create sends the form, goes working then done", async () => {
    const { ctl, rpc } = await toChoice();
    ctl.chooseNew();
    ctl.form.statusMode = "history";
    ctl.form.name = "  Search 2027 ";
    const p = ctl.create();
    expect(ctl.step).toBe("working");
    await p;
    expect(rpc).toHaveBeenCalledWith("tracker.create", {
      type: "google-sheets",
      statusMode: "history",
      title: "Search 2027",
    });
    expect(ctl.step).toBe("sites");
    expect(ctl.result?.snapshot.source?.id).toBe("sheet123");
    expect(ctl.sheetUrl).toBe(
      "https://docs.google.com/spreadsheets/d/sheet123/edit",
    );
  });

  it("changeFolder stores the pick, keeps the old one on cancel", async () => {
    const folder = vi
      .fn()
      .mockResolvedValueOnce({ folderId: "fo1", name: "Job search" })
      .mockResolvedValueOnce(null);
    const { ctl, rpc } = await toChoice({ folder });
    ctl.chooseNew();
    await ctl.changeFolder();
    expect(ctl.form.folder).toEqual({ folderId: "fo1", name: "Job search" });
    await ctl.changeFolder();
    expect(ctl.form.folder?.folderId).toBe("fo1");
    expect(ctl.step).toBe("statusMode");
    await ctl.create();
    expect(rpc).toHaveBeenLastCalledWith(
      "tracker.create",
      expect.objectContaining({ folderId: "fo1" }),
    );
  });

  it("chooseExisting opens the picked file; a cancelled pick stays on the choice", async () => {
    const spreadsheet = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ fileId: "f1", name: "Mine" });
    const { ctl, rpc } = await toChoice({ spreadsheet });
    await ctl.chooseExisting();
    expect(ctl.step).toBe("newOrExisting");
    expect(ctl.picking).toBe(false);
    await ctl.chooseExisting();
    expect(rpc).toHaveBeenLastCalledWith("tracker.open", {
      type: "google-sheets",
      fileId: "f1",
      name: "Mine",
    });
    expect(ctl.step).toBe("sites");
  });

  it("opening truncates a Drive file name to the validator's cap", async () => {
    const long = "n".repeat(MAX_NAME_LENGTH + 50);
    const spreadsheet = vi.fn(async () => ({ fileId: "f1", name: long }));
    const { ctl, rpc } = await toChoice({ spreadsheet });
    await ctl.chooseExisting();
    expect(rpc).toHaveBeenLastCalledWith("tracker.open", {
      type: "google-sheets",
      fileId: "f1",
      name: "n".repeat(MAX_NAME_LENGTH),
    });
    expect(ctl.step).toBe("sites");
  });

  describe("inspect before open", () => {
    const foreign = preview({
      tab: "Budget",
      isTracker: false,
      missingColumns: ["Company", "Status"],
      missingTabs: ["Statuses"],
      dataRows: 3,
    });
    const rpcFor = (p: TrackerPreview) =>
      vi.fn(async (method: string) =>
        method === "tracker.inspect" ? p : snap(),
      );
    const picked = () => vi.fn(async () => ({ fileId: "f1", name: "Mine" }));
    const opened = (rpc: ReturnType<typeof vi.fn>) =>
      rpc.mock.calls.some(([m]) => m === "tracker.open");

    it("a foreign spreadsheet is not opened until confirmed", async () => {
      const rpc = rpcFor(foreign);
      const { ctl } = await toChoice({ rpc, spreadsheet: picked() });
      await ctl.chooseExisting();
      expect(rpc).toHaveBeenCalledWith("tracker.inspect", { fileId: "f1" });
      expect(ctl.step).toBe("confirmOpen");
      expect(ctl.heading).toBe("Use “Mine” as your tracker?");
      expect(ctl.confirm?.preview).toEqual(foreign);
      expect(opened(rpc)).toBe(false);
      await ctl.confirmOpen();
      expect(rpc).toHaveBeenLastCalledWith("tracker.open", {
        type: "google-sheets",
        fileId: "f1",
        name: "Mine",
      });
      expect(ctl.step).toBe("sites");
    });

    it("Pick another returns to the choice and opens nothing", async () => {
      const rpc = rpcFor(foreign);
      const { ctl } = await toChoice({ rpc, spreadsheet: picked() });
      await ctl.chooseExisting();
      ctl.pickAnother();
      expect(ctl.step).toBe("newOrExisting");
      expect(ctl.confirm).toBeNull();
      expect(opened(rpc)).toBe(false);
    });

    it("a tracker opens without the extra step", async () => {
      const rpc = rpcFor(preview());
      const { ctl } = await toChoice({ rpc, spreadsheet: picked() });
      await ctl.chooseExisting();
      expect(opened(rpc)).toBe(true);
      expect(ctl.step).toBe("sites");
    });

    describe("view-only spreadsheet", () => {
      const viewTracker = preview({ canEdit: false });
      const viewForeign = preview({ canEdit: false, isTracker: false });

      it("a view-only tracker asks first and opens read-only on confirm", async () => {
        const rpc = rpcFor(viewTracker);
        const { ctl } = await toChoice({ rpc, spreadsheet: picked() });
        await ctl.chooseExisting();
        expect(ctl.step).toBe("readOnlyConfirm");
        expect(ctl.heading).toBe("View-only spreadsheet");
        expect(ctl.readOnly?.file.name).toBe("Mine");
        expect(opened(rpc)).toBe(false);
        await ctl.useReadOnly();
        expect(rpc).toHaveBeenLastCalledWith("tracker.open", {
          type: "google-sheets",
          fileId: "f1",
          name: "Mine",
        });
        expect(ctl.step).toBe("sites");
      });

      it("Pick another on the confirm step returns to the choice", async () => {
        const rpc = rpcFor(viewTracker);
        const { ctl } = await toChoice({ rpc, spreadsheet: picked() });
        await ctl.chooseExisting();
        ctl.pickAnother();
        expect(ctl.step).toBe("newOrExisting");
        expect(ctl.readOnly).toBeNull();
        expect(opened(rpc)).toBe(false);
      });

      it("a view-only non-tracker is refused and opens nothing", async () => {
        const rpc = rpcFor(viewForeign);
        const { ctl } = await toChoice({ rpc, spreadsheet: picked() });
        await ctl.chooseExisting();
        expect(ctl.step).toBe("readOnlyRefused");
        expect(ctl.heading).toBe("View-only spreadsheet");
        expect(opened(rpc)).toBe(false);
        ctl.back();
        expect(ctl.step).toBe("newOrExisting");
      });

      it("Pick another on the refused step reopens the Picker", async () => {
        const rpc = rpcFor(viewForeign);
        const spreadsheet = picked();
        const { ctl } = await toChoice({ rpc, spreadsheet });
        await ctl.chooseExisting();
        await ctl.pickAnother();
        expect(spreadsheet).toHaveBeenCalledTimes(2);
      });

      it("Pick another on the refused step keeps the file name while the Picker is open", async () => {
        const rpc = rpcFor(viewForeign);
        let finishPick!: (f: { fileId: string; name: string } | null) => void;
        const spreadsheet = vi
          .fn()
          .mockResolvedValueOnce({ fileId: "f1", name: "Mine" })
          .mockImplementationOnce(
            () => new Promise((resolve) => void (finishPick = resolve)),
          );
        const { ctl } = await toChoice({ rpc, spreadsheet });
        await ctl.chooseExisting();
        expect(ctl.step).toBe("readOnlyRefused");
        const picking = ctl.pickAnother();
        expect(ctl.step).toBe("readOnlyRefused");
        expect(ctl.readOnly?.file.name).toBe("Mine");
        await until(() => spreadsheet.mock.calls.length === 2); // the Picker is open
        finishPick(null);
        await picking;
        expect(ctl.step).toBe("newOrExisting");
      });

      it("pending writes on read-only open ask to discard, then retry", async () => {
        let n = 0;
        const rpc = vi.fn(async (method: string) => {
          if (method === "tracker.inspect") return viewTracker;
          if (method === "tracker.load") return snap({ pendingWrites: 2 });
          if (method === "tracker.open" && n++ === 0)
            throw Object.assign(new Error("p"), { code: "PendingWrites" });
          return snap();
        });
        const { ctl } = await toChoice({ rpc, spreadsheet: picked() });
        await ctl.chooseExisting();
        await ctl.useReadOnly();
        expect(ctl.step).toBe("discard");
        await ctl.discardAndContinue();
        expect(rpc).toHaveBeenLastCalledWith("tracker.open", {
          type: "google-sheets",
          fileId: "f1",
          name: "Mine",
          discardPending: true,
        });
        expect(ctl.step).toBe("sites");
      });
    });

    it("an expired sign-in during inspect shows the error step and opens nothing", async () => {
      const rpc = vi.fn(async (method: string) => {
        if (method === "tracker.inspect")
          throw new TrackerError("AuthExpired", "expired");
        return snap();
      });
      const { ctl } = await toChoice({ rpc, spreadsheet: picked() });
      await ctl.chooseExisting();
      expect(ctl.step).toBe("error");
      expect(ctl.error?.copy.message).toBe(
        "Your Google sign-in has expired. Sign in again.",
      );
      expect(ctl.error?.backTo).toBe("newOrExisting");
      expect(opened(rpc)).toBe(false);
    });

    it("a forbidden spreadsheet during inspect shows the error step with retry, and retry inspects again", async () => {
      let n = 0;
      const rpc = vi.fn(async (method: string) => {
        if (method === "tracker.inspect") {
          if (n++ === 0) throw new TrackerError("Forbidden", "no access");
          return preview();
        }
        return snap();
      });
      const { ctl } = await toChoice({ rpc, spreadsheet: picked() });
      await ctl.chooseExisting();
      expect(ctl.step).toBe("error");
      expect(ctl.error?.copy.message).toContain("refused access");
      expect(opened(rpc)).toBe(false);
      await ctl.retry();
      const inspects = rpc.mock.calls.filter(([m]) => m === "tracker.inspect");
      expect(inspects).toHaveLength(2);
      expect(opened(rpc)).toBe(true);
      expect(ctl.step).toBe("sites");
    });

    it("a ReadOnly refusal from open shows its own text", async () => {
      const text = "This spreadsheet is view-only and has no tracker.";
      const rpc = vi.fn(async (method: string) => {
        if (method === "tracker.inspect") return preview();
        if (method === "tracker.open") throw new TrackerError("ReadOnly", text);
        return snap();
      });
      const { ctl } = await toChoice({ rpc, spreadsheet: picked() });
      await ctl.chooseExisting();
      expect(ctl.step).toBe("error");
      expect(ctl.error?.copy.message).toBe(text);
    });

    it("an inspect failure shows the error and Try again inspects again", async () => {
      let n = 0;
      const rpc = vi.fn(async (method: string) => {
        if (method === "tracker.inspect" && n++ === 0)
          throw new TrackerError("Offline", "x");
        return method === "tracker.inspect" ? preview() : snap();
      });
      const { ctl } = await toChoice({ rpc, spreadsheet: picked() });
      await ctl.chooseExisting();
      expect(ctl.step).toBe("error");
      expect(opened(rpc)).toBe(false);
      await ctl.retry();
      expect(ctl.step).toBe("sites");
    });
  });

  it("a stale token is refreshed before the picker opens", async () => {
    const tokens = ["cached", "fresh"];
    const getToken = vi.fn(async (i: boolean) => {
      if (i) return "first";
      return tokens.shift() as string;
    });
    const spreadsheet = vi.fn(async () => null);
    const { ctl } = setup({ getToken, spreadsheet });
    await settle();
    await ctl.pickGoogle(); // consumes "cached"
    await ctl.chooseExisting();
    expect(spreadsheet).toHaveBeenCalledWith(
      expect.objectContaining({ token: "fresh" }),
    );
    expect(getToken).toHaveBeenLastCalledWith(false);
  });

  it("the folder picker also gets a fresh token", async () => {
    const tokens = ["cached", "fresh"];
    const getToken = vi.fn(async () => tokens.shift() as string);
    const folder = vi.fn(async () => null);
    const { ctl } = setup({ getToken, folder });
    await settle();
    await ctl.pickGoogle(); // consumes "cached"
    ctl.chooseNew();
    await ctl.changeFolder();
    expect(folder).toHaveBeenCalledWith(
      expect.objectContaining({ token: "fresh" }),
    );
  });

  it("an expired sign-in at pick time returns to the sign-in step", async () => {
    let calls = 0;
    const getToken = vi.fn(async (interactive: boolean) => {
      if (interactive || calls++ === 0) return "tok";
      throw new TrackerError("AuthExpired", "expired");
    });
    const spreadsheet = vi.fn();
    const { ctl } = setup({ getToken, spreadsheet });
    await settle();
    await ctl.pickGoogle(); // consumes the first silent "tok"
    ctl.form.name = "Mine";
    ctl.form.statusMode = "history";
    await ctl.chooseExisting();
    expect(spreadsheet).not.toHaveBeenCalled();
    expect(ctl.step).toBe("signIn");
    expect(ctl.error).toBeNull();
    expect(ctl.picking).toBe(false);
    expect(ctl.form.name).toBe("Mine");
    expect(ctl.form.statusMode).toBe("history");
    // Signing in again proceeds to the same choice.
    await ctl.signIn();
    expect(ctl.step).toBe("newOrExisting");
  });

  it("an expired sign-in at folder pick time returns to sign-in and keeps the form", async () => {
    let calls = 0;
    const getToken = vi.fn(async () => {
      if (calls++ === 0) return "tok";
      throw new TrackerError("AuthExpired", "expired");
    });
    const folder = vi.fn();
    const { ctl } = setup({ getToken, folder });
    await settle();
    await ctl.pickGoogle(); // consumes the first silent "tok"
    ctl.chooseNew();
    ctl.form.name = "Mine";
    ctl.form.statusMode = "history";
    await ctl.changeFolder();
    expect(folder).not.toHaveBeenCalled();
    expect(ctl.step).toBe("signIn");
    expect(ctl.error).toBeNull();
    expect(ctl.pickingFolder).toBe(false);
    expect(ctl.form.name).toBe("Mine");
    expect(ctl.form.statusMode).toBe("history");
  });

  it("sets the page title on the storage step", async () => {
    const setTitle = vi.fn();
    const { ctl } = setup({}, { setTitle });
    await settle();
    expect(ctl.step).toBe("storage");
    expect(setTitle).toHaveBeenLastCalledWith(
      expect.stringMatching(/ – Where should your tracker live\?$/),
    );
  });

  it("retry repeats the failed pick; back returns to the choice", async () => {
    const spreadsheet = vi
      .fn()
      .mockRejectedValueOnce(new TrackerError("PickerUnavailable", "x"))
      .mockResolvedValue({ fileId: "f", name: "n" });
    const { ctl } = await toChoice({ spreadsheet });
    await ctl.chooseExisting();
    expect(ctl.step).toBe("error");
    expect(ctl.error?.backTo).toBe("newOrExisting");
    expect(ctl.error?.copy.message).toMatch(/picker didn't load/);
    await ctl.retry();
    expect(ctl.step).toBe("sites");
    expect(spreadsheet).toHaveBeenCalledTimes(2);
  });

  it("retry repeats an open with the same file, without reopening the picker", async () => {
    let opens = 0;
    const rpc = vi.fn(async (m: string) => {
      if (m === "tracker.inspect") return preview();
      if (m === "tracker.open" && opens++ === 0)
        throw new TrackerError("Offline", "x");
      return snap();
    });
    const spreadsheet = vi.fn(async () => ({ fileId: "f1", name: "Mine" }));
    const { ctl } = await toChoice({ rpc, spreadsheet });
    await ctl.chooseExisting();
    expect(ctl.step).toBe("error");
    await ctl.retry();
    expect(ctl.step).toBe("sites");
    expect(spreadsheet).toHaveBeenCalledTimes(1);
    const calls = rpc.mock.calls as unknown[][];
    const opensSent = calls.filter((c) => c[0] === "tracker.open");
    expect(opensSent).toHaveLength(2);
    expect(opensSent[1]?.[1]).toEqual(opensSent[0]?.[1]);
  });

  it("a failed create keeps the form; error detail is separate from the copy", async () => {
    const rpc = vi.fn(async (m: string) => {
      if (m === "tracker.create") throw new Error("HTTP 500 body");
      return snap();
    });
    const { ctl } = await toChoice({ rpc });
    ctl.chooseNew();
    ctl.form.name = "Mine";
    await ctl.create();
    expect(ctl.step).toBe("error");
    expect(ctl.error?.copy.message).not.toContain("500");
    expect(ctl.error?.copy.detail).toBe("HTTP 500 body");
    ctl.back();
    expect(ctl.step).toBe("newOrExisting");
    expect(ctl.form.name).toBe("Mine");
  });

  describe("PendingWrites", () => {
    const pendingRpc = (count: number) =>
      vi.fn(async (m: string, p?: unknown) => {
        if (m === "tracker.load") return snap({ pendingWrites: count });
        if (m === "auth.changed") return undefined;
        if (m === "tracker.inspect") return preview();
        if (!(p as { discardPending?: boolean })?.discardPending)
          throw new TrackerError("PendingWrites", "pending");
        return m === "tracker.create"
          ? { snapshot: snap(), folderMoveFailed: false }
          : snap();
      });

    it("asks before discarding, then repeats with discardPending", async () => {
      const rpc = pendingRpc(3);
      const spreadsheet = vi.fn(async () => ({ fileId: "f1", name: "Mine" }));
      const { ctl } = await toChoice({ rpc, spreadsheet });
      await ctl.chooseExisting();
      expect(ctl.step).toBe("discard");
      expect(ctl.discard?.count).toBe(3);
      await ctl.discardAndContinue();
      expect(ctl.step).toBe("sites");
      expect(ctl.discard).toBeNull();
      expect(rpc).toHaveBeenLastCalledWith("tracker.open", {
        type: "google-sheets",
        fileId: "f1",
        name: "Mine",
        discardPending: true,
      });
    });

    it("keeping them goes back to where the action started", async () => {
      const { ctl, rpc } = await toChoice({ rpc: pendingRpc(2) });
      ctl.chooseNew();
      await ctl.create();
      expect(ctl.step).toBe("discard");
      ctl.keepPending();
      expect(ctl.step).toBe("newOrExisting");
      expect(ctl.discard).toBeNull();
      expect(
        rpc.mock.calls.some(
          (c) => (c[1] as { discardPending?: boolean })?.discardPending,
        ),
      ).toBe(false);
    });

    it("count 0 just repeats the action without asking", async () => {
      let first = true;
      const rpc = vi.fn(async (m: string) => {
        if (m === "tracker.load") return snap({ pendingWrites: 0 });
        if (m === "tracker.create") {
          if (first) {
            first = false;
            throw new TrackerError("PendingWrites", "pending");
          }
          return { snapshot: snap(), folderMoveFailed: false };
        }
        return undefined;
      });
      const { ctl } = await toChoice({ rpc });
      ctl.chooseNew();
      await ctl.create();
      expect(ctl.step).toBe("sites");
      const calls = rpc.mock.calls as unknown[][];
      const creates = calls.filter((c) => c[0] === "tracker.create");
      expect(creates).toHaveLength(2);
      expect(creates[1]?.[1]).not.toHaveProperty("discardPending");
    });

    it("asks without a number when the count cannot be read", async () => {
      const rpc = vi.fn(async (m: string) => {
        if (m === "tracker.load") throw new Error("down");
        if (m === "tracker.create")
          throw new TrackerError("PendingWrites", "p");
        return undefined;
      });
      const { ctl } = await toChoice({ rpc });
      ctl.chooseNew();
      await ctl.create();
      expect(ctl.step).toBe("discard");
      expect(ctl.discard?.count).toBeNull();
    });
  });

  it("reports the folder move failure and a load problem", async () => {
    const rpc = vi.fn(async (m: string) =>
      m === "tracker.create"
        ? { snapshot: snap({ stale: true }), folderMoveFailed: true }
        : undefined,
    );
    const { ctl } = await toChoice({ rpc });
    ctl.chooseNew();
    await ctl.create();
    expect(ctl.result?.folderMoveFailed).toBe(true);
    expect(ctl.loadProblem).toBe("The tracker could not be loaded.");
    ctl.continueFromSites();
    expect(ctl.heading).toBe("Connected, but not loaded");
  });

  it("sets the page title on every step and calls the callbacks", async () => {
    const setTitle = vi.fn(),
      onFinished = vi.fn(),
      onCancel = vi.fn();
    const { ctl } = setup({}, { setTitle, onFinished, onCancel });
    await settle();
    await ctl.pickGoogle();
    expect(setTitle).toHaveBeenLastCalledWith(
      expect.stringMatching(/ – Start a new tracker/),
    );
    ctl.cancel();
    expect(onCancel).toHaveBeenCalledTimes(1);
    ctl.chooseNew();
    await ctl.create();
    expect(setTitle).toHaveBeenLastCalledWith(
      expect.stringMatching(/ – Show your tracker on job sites$/),
    );
    ctl.continueFromSites();
    expect(setTitle).toHaveBeenLastCalledWith(
      expect.stringMatching(/ – All set$/),
    );
    ctl.finish();
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it("signIn is not re-entrant", async () => {
    let finish!: (t: string) => void;
    const getToken = vi.fn((i: boolean) =>
      i
        ? new Promise<string>((r) => void (finish = r))
        : Promise.reject(new TrackerError("AuthExpired", "x")),
    );
    const { ctl } = setup({ getToken });
    await until(() => !ctl.checking);
    const a = ctl.signIn();
    void ctl.signIn();
    expect(getToken.mock.calls.filter((c) => c[0] === true)).toHaveLength(1);
    finish("tok");
    await a;
    await settle();
    expect(ctl.step).toBe("newOrExisting");
  });

  describe("switchAccount", () => {
    it("signs out, tells the worker, and returns to the sign-in step", async () => {
      const { ctl, rpc, signOut } = await toChoice();
      await ctl.switchAccount();
      expect(signOut).toHaveBeenCalledTimes(1);
      expect(rpc).toHaveBeenLastCalledWith("auth.changed", { signedIn: false });
      expect(ctl.step).toBe("signIn");
      expect(ctl.switchingAccount).toBe(false);
    });

    it("works from the new tracker form too", async () => {
      const { ctl } = await toChoice();
      ctl.chooseNew();
      await ctl.switchAccount();
      expect(ctl.step).toBe("signIn");
    });

    it("is busy while signing out and ignores a second press", async () => {
      let release!: () => void;
      const signOut = vi.fn(() => new Promise<void>((r) => (release = r)));
      const { ctl } = await toChoice({ signOut });
      const first = ctl.switchAccount();
      expect(ctl.switchingAccount).toBe(true);
      await ctl.switchAccount();
      expect(signOut).toHaveBeenCalledTimes(1);
      release();
      await first;
      expect(ctl.switchingAccount).toBe(false);
    });

    it("still returns to sign-in when the worker cannot be told", async () => {
      const rpc = vi.fn(async (m: string) =>
        m === "auth.changed" ? Promise.reject(new Error("asleep")) : snap(),
      );
      const s = setup({ getToken: vi.fn(async () => "tok"), rpc });
      await settle();
      await s.ctl.pickGoogle();
      await s.ctl.switchAccount();
      expect(s.ctl.step).toBe("signIn");
      expect(s.ctl.error).toBeNull();
    });

    it("shows the error and stays signed in when signing out fails; Back returns to the step", async () => {
      const signOut = vi.fn(async () => Promise.reject(new Error("broken")));
      const { ctl, rpc } = await toChoice({ signOut });
      ctl.chooseNew();
      await ctl.switchAccount();
      expect(ctl.step).toBe("error");
      expect(rpc).not.toHaveBeenCalledWith("auth.changed", { signedIn: false });
      ctl.back();
      expect(ctl.step).toBe("statusMode");
    });
  });
});
