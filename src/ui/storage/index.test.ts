import { describe, expect, it, vi } from "vitest";
import { BACKEND_TYPES } from "@/backends/types";
import { TRACKER_ERROR_CODES, wayOut, type WayOut } from "@/errors";
import { settingsSnap } from "@@/test/helpers/settings";
import { STORAGES, storageOf } from "./index";

const WAYS = [
  ...new Set(TRACKER_ERROR_CODES.map((code) => wayOut({ code }))),
].filter((w): w is WayOut => w !== null);

describe("every storage", () => {
  it.each(BACKEND_TYPES.flatMap((t) => WAYS.map((w) => [t, w] as const)))(
    "%s says what to do about %s, also without an error to quote",
    (type, way) => {
      const snap = settingsSnap({
        backend: type,
        source: { id: "i1", name: "Jobs" },
      });
      const { text, button } = STORAGES[type].out[way](snap);
      expect(text).toMatch(/\S.*\.$/);
      expect(button).toBeTruthy();
    },
  );

  it.each(BACKEND_TYPES)("%s has no link without a tracker", (type) => {
    const none = settingsSnap({ backend: type, source: null });
    expect(STORAGES[type].link.tracker(none)).toBeNull();
    expect(STORAGES[type].link.row(none, 3)).toBeNull();
  });

  it("without a tracker the pages speak of Google Sheets", () => {
    expect(storageOf(null)).toBe(STORAGES["google-sheets"]);
    expect(storageOf(undefined)).toBe(STORAGES["google-sheets"]);
  });
});

describe("signIn", () => {
  const services = () => ({
    auth: { getToken: vi.fn(async () => "t"), signOut: vi.fn() },
    rpc: vi.fn(async () => undefined),
  });

  it("Google Sheets asks for the token within the click and tells the worker", async () => {
    const s = services();
    const done = STORAGES["google-sheets"].signIn(s as never);
    expect(s.auth.getToken).toHaveBeenCalledWith(true);
    await done;
    expect(s.rpc).toHaveBeenCalledWith("auth.changed", { signedIn: true });
  });

  it("a file has nothing to sign in to", async () => {
    const s = services();
    await STORAGES.excel.signIn(s as never);
    expect(s.auth.getToken).not.toHaveBeenCalled();
    expect(s.rpc).not.toHaveBeenCalled();
  });
});
