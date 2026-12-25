import { describe, expect, it, vi } from "vitest";
import type { Services } from "@/ui/shared/services";
import {
  SIGN_IN_NEEDED,
  chooseFolder,
  chooseSpreadsheet,
  createRequest,
  isSignInCancelled,
  openRequest,
  sheetUrlOf,
} from "./google-steps";

const google = (getToken: () => Promise<string>) =>
  ({
    auth: { getToken: vi.fn(getToken), signOut: vi.fn() },
    pick: {
      folder: vi.fn(async () => null),
      spreadsheet: vi.fn(async () => null),
    },
  }) as unknown as Pick<Services, "auth" | "pick">;

describe("google-steps", () => {
  it("passes a fresh token to the picker", async () => {
    const g = google(async () => "tok");
    await chooseFolder(g);
    expect(g.pick.folder).toHaveBeenCalledWith(
      expect.objectContaining({ token: "tok" }),
    );
    await chooseSpreadsheet(g);
    expect(g.pick.spreadsheet).toHaveBeenCalledWith(
      expect.objectContaining({ token: "tok" }),
    );
  });

  it("asks for sign-in when the token expired, without opening the picker", async () => {
    const g = google(async () => {
      throw Object.assign(new Error("x"), { code: "AuthExpired" });
    });
    expect(await chooseSpreadsheet(g)).toBe(SIGN_IN_NEEDED);
    expect(g.pick.spreadsheet).not.toHaveBeenCalled();
  });

  it("rethrows other token errors", async () => {
    const g = google(async () => {
      throw new Error("boom");
    });
    await expect(chooseFolder(g)).rejects.toThrow("boom");
  });

  it("recognises a cancelled sign-in", () => {
    expect(isSignInCancelled({ code: "SignInCancelled" })).toBe(true);
    expect(isSignInCancelled(new Error("x"))).toBe(false);
    expect(isSignInCancelled(null)).toBe(false);
  });

  it("builds requests, adding discardPending only when asked", () => {
    const form = { statusMode: "history" as const, name: " T ", folder: null };
    expect(createRequest(form, false)).toEqual({
      type: "google-sheets",
      statusMode: "history",
      title: "T",
    });
    expect(
      createRequest({ ...form, folder: { folderId: "f", name: "F" } }, true),
    ).toMatchObject({ folderId: "f", discardPending: true });
    expect(openRequest({ fileId: "i", name: "n" }, true)).toEqual({
      type: "google-sheets",
      fileId: "i",
      name: "n",
      discardPending: true,
    });
  });

  it("has no sheet URL without a result", () => {
    expect(sheetUrlOf(null)).toBeNull();
  });
});
