import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { until } from "@@/test/helpers/until";
import { registerDraftCleanup } from "./draft-cleanup";

const drop = vi.hoisted(() => vi.fn(async () => {}));
const clear = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("./contract/drafts", () => ({ dropDraft: drop, clearDrafts: clear }));

beforeEach(() => {
  drop.mockClear();
  clear.mockClear();
});

describe("registerDraftCleanup", () => {
  it("registers both listeners at once and acts only when they fire", () => {
    let onRemoved: (id: number) => void = () => {};
    let onStartup: () => void = () => {};
    registerDraftCleanup({
      tabRemoved: { addListener: (cb) => (onRemoved = cb) },
      startup: { addListener: (cb) => (onStartup = cb) },
    });
    expect(drop).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    onRemoved(7);
    expect(drop).toHaveBeenCalledWith(7);
    expect(clear).not.toHaveBeenCalled();
    onStartup();
    expect(clear).toHaveBeenCalledTimes(1);
  });

  it("forgets the removed detail when the browser starts", async () => {
    await fakeBrowser.storage.local.set({
      "sh:removedDetail": { undoId: "u" },
    });
    let onStartup: () => void = () => {};
    registerDraftCleanup({
      tabRemoved: { addListener: () => {} },
      startup: { addListener: (cb) => (onStartup = cb) },
    });
    onStartup();
    await until(async () => {
      const v = await fakeBrowser.storage.local.get("sh:removedDetail");
      expect(v["sh:removedDetail"]).toBeUndefined();
    });
  });
});
