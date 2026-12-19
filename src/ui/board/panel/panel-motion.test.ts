// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TransitionConfig } from "svelte/transition";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  ACME,
  mountPanel,
  NOW,
  openAcme,
  panelField,
  panelRow,
  stubWidth,
  tabSnap,
} from "@@/test/helpers/board";
import { must } from "@@/test/helpers/must";
import { spyAnimate } from "@@/test/helpers/motion";
import { growX, slideInX } from "../shared/motion";
import { panelMotion } from "./panel-motion";

function cssOf(t: TransitionConfig, progress: number): string {
  if (!t.css) throw new Error("expected css transition");
  return t.css(progress, 0);
}

function node(): Element {
  return {
    getBoundingClientRect: () => ({ width: 200 }),
  } as unknown as Element;
}

describe("panelMotion", () => {
  it("delegates to growX when docked", () => {
    const n = node();
    expect(cssOf(panelMotion(n, { mode: "docked", duration: 180 }), 0.5)).toBe(
      cssOf(growX(n, { duration: 180 }), 0.5),
    );
  });

  it("delegates to slideInX for overlay and full", () => {
    for (const mode of ["overlay", "full"] as const) {
      const n = node();
      expect(cssOf(panelMotion(n, { mode, duration: 180 }), 0.5)).toBe(
        cssOf(slideInX(n, { duration: 180 }), 0.5),
      );
    }
  });
});

describe("panel motion", () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    location.hash = "";
    stubWidth(1280);
    await fakeBrowser.storage.local.clear();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  afterEach(() => vi.restoreAllMocks());

  it("animates opening, not switching cards", async () => {
    stubWidth(1280, false);
    const spy = spyAnimate();
    mountPanel(tabSnap([ACME(), panelRow("Globex", ["Applied"], 3)]));
    await screen.findAllByText("Acme");
    expect(spy).not.toHaveBeenCalled();
    const panel = await openAcme();
    const on = () => spy.mock.contexts.filter((c) => c === panel).length;
    await waitFor(() => expect(on()).toBeGreaterThan(0));
    const before = on();
    const other = must(
      (await screen.findAllByText("Globex"))[0]?.closest("button"),
    );
    await fireEvent.click(other);
    await waitFor(() => expect(panelField("Company")).toBeTruthy());
    expect(on()).toBe(before);
  });
});
