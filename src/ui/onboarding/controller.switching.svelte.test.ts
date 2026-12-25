import { describe, expect, it, vi } from "vitest";
import { TrackerError } from "@/errors";
import {
  snap,
  preview,
  setup,
  toChoice,
  settle,
  until,
} from "@@/test/helpers/onboarding-controller";

describe("onboarding controller: switching", () => {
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
    const setTitle = vi.fn();
    const onFinished = vi.fn();
    const onCancel = vi.fn();
    const { ctl } = setup({}, { setTitle, onFinished, onCancel });
    await until(() => !ctl.checking);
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
        ? new Promise<string>((r) => {
            finish = r;
          })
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
      const rpc = vi.fn(async (method: string) => {
        if (method === "auth.changed") throw new Error("worker asleep");
        return snap();
      });
      const s = setup({ getToken: vi.fn(async () => "tok"), rpc });
      await until(() => !s.ctl.checking);
      await s.ctl.switchAccount();
      expect(s.ctl.step).toBe("signIn");
      expect(s.ctl.error).toBeNull();
    });

    it("shows the error and stays signed in when signing out fails; Back returns to the step", async () => {
      const signOut = vi.fn(async () => {
        throw new Error("storage broken");
      });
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
