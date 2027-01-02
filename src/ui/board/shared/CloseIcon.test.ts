// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, within } from "@testing-library/svelte";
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

// A character the bundled font lacks makes the browser search the system's fonts when it is first drawn,
// 20-30 ms in the middle of the opening animation (board HLD §7 Responsiveness).
describe("the close buttons draw their cross", () => {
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

  const expectDrawn = (dialog: HTMLElement) => {
    const close = within(dialog).getByRole("button", { name: "Close" });
    expect(close.querySelector("svg")).not.toBeNull();
    expect(close.textContent?.trim()).toBe("");
  };

  it("in the card panel", async () => {
    mountPanel(tabSnap([ACME()]));
    expectDrawn(await openAcme());
  });

  it("in the add dialog", async () => {
    mountPanel(tabSnap([ACME()]));
    await screen.findAllByText("Acme");
    await fireEvent.click(screen.getByRole("button", { name: /Add job/ }));
    expectDrawn(await screen.findByRole("dialog", { name: /Add a job/ }));
  });
});
