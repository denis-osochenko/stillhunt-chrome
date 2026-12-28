import { afterEach, describe, expect, it, vi } from "vitest";
import { copyText } from "./clipboard";

afterEach(() => vi.unstubAllGlobals());

describe("copyText", () => {
  it("calls the navigator.clipboard.writeText installed after the module was loaded", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await copyText("+48 555 010 199");
    expect(writeText).toHaveBeenCalledExactlyOnceWith("+48 555 010 199");
  });

  it("rejects when writeText rejects, and when navigator.clipboard is missing", async () => {
    vi.stubGlobal("navigator", {
      clipboard: { writeText: () => Promise.reject(new Error("denied")) },
    });
    await expect(copyText("x")).rejects.toThrow("denied");
    vi.stubGlobal("navigator", {});
    await expect(copyText("x")).rejects.toThrow();
  });
});
