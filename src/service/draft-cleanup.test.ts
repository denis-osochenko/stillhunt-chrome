import { beforeEach, describe, expect, it, vi } from "vitest";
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
});
