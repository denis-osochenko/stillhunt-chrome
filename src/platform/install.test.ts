import { beforeEach, describe, expect, it, vi } from "vitest";
import { must } from "@@/test/helpers/must";
import { until } from "@@/test/helpers/until";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { onInstalled } from "./install";

const create = vi.fn();
const updated = vi.fn(async () => {});

beforeEach(() => {
  create.mockReset();
  updated.mockClear();
  (browser as unknown as { tabs: unknown }).tabs = { create };
});

describe("onInstalled", () => {
  it("opens the onboarding page on install", () => {
    onInstalled({ reason: "install" }, updated);
    expect(updated).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(1);
    const { url } = must(create.mock.calls[0])[0] as { url: string };
    expect(url).toMatch(/options\.html\?onboarding=1$/);
  });
  it("reads the tracker again after an update, and opens no tab", () => {
    onInstalled({ reason: "update" }, updated);
    expect(updated).toHaveBeenCalledOnce();
    expect(create).not.toHaveBeenCalled();
  });
  it.each(["install", "update"])("migrates storage on %s", async (reason) => {
    fakeBrowser.reset();
    await fakeBrowser.storage.local.set({ "sh:snapshot": { rows: [] } });
    onInstalled({ reason }, updated);
    await until(async () => {
      const got = await fakeBrowser.storage.local.get([
        "sh:version",
        "sh:snapshot",
      ]);
      expect(got["sh:version"]).toBe(1);
      expect(got["sh:snapshot"]).toBeUndefined();
    });
  });
});
