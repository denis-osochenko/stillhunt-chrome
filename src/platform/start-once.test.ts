import { describe, expect, it, vi } from "vitest";
import { onContextGone, startOnce, type StartDeps } from "./start-once";

interface Fakes {
  d: StartDeps;
  dispose: ReturnType<typeof vi.fn>;
  unsub: ReturnType<typeof vi.fn>;
  emit: (r: Record<string, boolean>) => void;
}

function fakes(overrides: Partial<StartDeps> = {}): Fakes {
  const dispose = vi.fn();
  const unsub = vi.fn();
  let onSiteOn: ((r: Record<string, boolean>) => void) | null = null;
  const d: StartDeps = {
    start: vi.fn(() => ({ dispose })),
    siteId: "linkedin",
    readSiteOn: vi.fn(async () => ({})),
    watchSiteOn: vi.fn((cb) => {
      onSiteOn = cb;
      return unsub;
    }),
    flagHolder: {},
    ...overrides,
  };
  return {
    d,
    dispose,
    unsub,
    emit: (r) => {
      if (onSiteOn) onSiteOn(r);
    },
  };
}

describe("startOnce", () => {
  it("once guard: second call starts nothing", async () => {
    const { d } = fakes();
    await startOnce(d);
    await startOnce(d);
    expect(d.start).toHaveBeenCalledTimes(1);
    expect(d.watchSiteOn).toHaveBeenCalledTimes(1);
  });

  it("siteOn false at start: does not start", async () => {
    const { d } = fakes({ readSiteOn: async () => ({ linkedin: false }) });
    await startOnce(d);
    expect(d.start).not.toHaveBeenCalled();
    expect(d.watchSiteOn).not.toHaveBeenCalled();
    expect(d.flagHolder.__shPage).toBe(false);
  });

  it("absent key: starts and keeps running", async () => {
    const { d, emit, dispose, unsub } = fakes();
    await startOnce(d);
    expect(d.start).toHaveBeenCalledTimes(1);
    expect(d.watchSiteOn).toHaveBeenCalledTimes(1);
    emit({});
    expect(dispose).not.toHaveBeenCalled();
    expect(unsub).not.toHaveBeenCalled();
  });

  it("siteOn turns false: disposes and unsubscribes", async () => {
    const { d, emit, dispose, unsub } = fakes();
    await startOnce(d);
    emit({ linkedin: false });
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(unsub).toHaveBeenCalledTimes(1);
  });

  it("other site's false is ignored", async () => {
    const { d, emit, dispose, unsub } = fakes();
    await startOnce(d);
    emit({ other: false });
    expect(dispose).not.toHaveBeenCalled();
    expect(unsub).not.toHaveBeenCalled();
  });

  it("turned off then on again in the same tab: the next injection starts", async () => {
    const { d, emit } = fakes();
    await startOnce(d);
    emit({ linkedin: false });
    await startOnce(d);
    expect(d.start).toHaveBeenCalledTimes(2);
  });

  it("a failing siteOn read leaves the tab free for a later start", async () => {
    const { d } = fakes({
      readSiteOn: async () => {
        throw new Error("Extension context invalidated.");
      },
    });
    await startOnce(d);
    expect(d.start).not.toHaveBeenCalled();
    expect(d.flagHolder.__shPage).toBe(false);
  });
});

describe("onContextGone", () => {
  it("a newer copy of the script in the tab does not orphan the running page", () => {
    const orphan = vi.fn();
    onContextGone(() => true, orphan)();
    expect(orphan).not.toHaveBeenCalled();
  });

  it("an extension update or removal orphans it", () => {
    const orphan = vi.fn();
    onContextGone(() => false, orphan)();
    expect(orphan).toHaveBeenCalledTimes(1);
  });
});
