// @vitest-environment happy-dom
import { cleanup, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  ACME,
  mountPanel,
  NOW,
  openAcme,
  stubWidth,
  tabSnap,
} from "@@/test/helpers/board";
import { createPanelSize } from "./panel-size.svelte";

let setWidth: (w: number) => void;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  location.hash = "";
  setWidth = stubWidth(1280);
  await fakeBrowser.storage.local.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("panel-size", () => {
  const cases: [number, string, number][] = [
    [2400, "docked", 600],
    [2399, "docked", 540],
    [1800, "docked", 540],
    [1799, "overlay", 460],
    [900, "overlay", 460],
    [899, "full", 0],
  ];
  it.each(cases)("%i px is %s (%i)", (w, mode, width) => {
    stubWidth(w);
    const size = createPanelSize();
    expect(size.mode).toBe(mode);
    expect(size.width).toBe(width);
    size.destroy();
  });

  it("follows a resize and stops after destroy", () => {
    const set = stubWidth(1000);
    const size = createPanelSize();
    set(2000);
    expect(size.mode).toBe("docked");
    size.destroy();
    set(500);
    expect(size.mode).toBe("docked");
  });

  it("places the open panel by the window width", async () => {
    setWidth(1900);
    mountPanel(tabSnap([ACME()]));
    const panel = await openAcme();
    expect(panel.className).toContain("docked");
    expect(panel.style.width).toBe("540px");
    setWidth(1200);
    await waitFor(() => expect(panel.className).toContain("overlay"));
    expect(panel.style.width).toBe("460px");
    setWidth(600);
    await waitFor(() => expect(panel.className).toContain("full"));
  });
});
