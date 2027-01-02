// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

  const room = () => must(document.querySelector<HTMLElement>(".dock")).style;

  it("a docked panel takes its room at once and gives it back at once, while it slides", async () => {
    stubWidth(1920, false);
    spyAnimate();
    mountPanel(tabSnap([ACME()]));
    await screen.findAllByText("Acme");
    expect(room().width).toBe("0px");
    const panel = await openAcme();
    expect(room().width).toBe("540px");
    await fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(panel.isConnected).toBe(true); // still sliding out
    expect(room().width).toBe("0px");
  });

  it("an overlay panel takes no room from the board", async () => {
    mountPanel(tabSnap([ACME()]));
    await openAcme();
    expect(room().width).toBe("0px");
  });
});
