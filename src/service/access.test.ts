import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  clearAccess,
  demoteIfViewOnly,
  readAccess,
  writeAccess,
} from "./access";

const T = "google-sheets:abc";

describe("access record", () => {
  beforeEach(() => fakeBrowser.reset());

  it("no record, or no target, reads as edit", async () => {
    expect(await readAccess(T)).toBe("edit");
    expect(await readAccess(undefined)).toBe("edit");
  });

  it("round trips under sh:access in storage.local", async () => {
    await writeAccess(T, "read-only", 5);
    expect(await readAccess(T)).toBe("read-only");
    expect(
      (await fakeBrowser.storage.local.get("sh:access"))["sh:access"],
    ).toEqual({
      target: T,
      access: "read-only",
      checkedAt: 5,
    });
  });

  it("a record of another tracker reads as edit", async () => {
    await writeAccess("google-sheets:other", "read-only", 5);
    expect(await readAccess(T)).toBe("edit");
  });

  it("a malformed record reads as edit", async () => {
    for (const bad of [
      "x",
      { target: T, access: "nope", checkedAt: 1 },
      { target: T, access: "read-only" },
    ]) {
      await fakeBrowser.storage.local.set({ "sh:access": bad });
      expect(await readAccess(T)).toBe("edit");
    }
  });

  it("clearAccess removes the record", async () => {
    await writeAccess(T, "read-only", 5);
    await clearAccess();
    expect(await readAccess(T)).toBe("edit");
  });
});

describe("demoteIfViewOnly", () => {
  beforeEach(() => fakeBrowser.reset());

  it("stores read-only when Drive says the file is not editable", async () => {
    expect(
      await demoteIfViewOnly(
        async () => false,
        () => writeAccess(T, "read-only", 9),
      ),
    ).toBe(true);
    expect(await readAccess(T)).toBe("read-only");
  });

  it("leaves access alone when editable or when the check fails", async () => {
    expect(
      await demoteIfViewOnly(
        async () => true,
        () => writeAccess(T, "read-only", 9),
      ),
    ).toBe(false);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const boom = async (): Promise<boolean> => {
      throw new Error("offline");
    };
    expect(
      await demoteIfViewOnly(boom, () => writeAccess(T, "read-only", 9)),
    ).toBe(false);
    expect(await readAccess(T)).toBe("edit");
  });
});
