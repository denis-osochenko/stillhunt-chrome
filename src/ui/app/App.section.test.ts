// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fakeServices } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import App from "./App.svelte";

const SECTION = "#settings/my-details";
const scroll = vi.fn();

beforeEach(() => {
  location.hash = "";
  scroll.mockClear();
  Element.prototype.scrollIntoView = scroll;
});
afterEach(() => {
  cleanup();
  location.hash = "";
});

function mount(over: Partial<TrackerSnapshot> = {}, forceOnboarding = false) {
  const s = settingsSnap(over);
  const onOnboardingFinished = vi.fn();
  render(App, {
    services: fakeServices({
      rpc: vi.fn(async () => s) as never,
      snapshots: { read: async () => s, subscribe: () => () => {} },
    }),
    forceOnboarding,
    onOnboardingFinished,
  } as never);
  return onOnboardingFinished;
}
/** What the popup's Edit does to an open page. */
function visit(hash: string) {
  location.hash = hash;
  window.dispatchEvent(new Event("hashchange"));
}
const onSection = () =>
  until(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { name: "My details" }),
    ),
  );

describe("the address of the My details section", () => {
  it("a page opened with it scrolls to the section and focuses its heading", async () => {
    location.hash = SECTION;
    mount();
    await onSection();
    expect(scroll).toHaveBeenCalledWith({ block: "start" });
    expect(document.title).toBe(`${PRODUCT_NAME} settings`);
  });

  it("works again on the same page: the address goes back to #settings", async () => {
    mount();
    await screen.findByRole("heading", { name: "My details" });
    visit(SECTION);
    await onSection();
    expect(location.hash).toBe("#settings");
    screen.getByRole("button", { name: "← Board" }).focus();
    visit(SECTION);
    await onSection();
    expect(scroll).toHaveBeenCalledTimes(2);
  });

  it("switches from the board", async () => {
    location.hash = "#board";
    mount();
    await screen.findByRole("main", { name: "Board" });
    visit(SECTION);
    await onSection();
  });

  it("a plain #settings moves neither the page nor the focus", async () => {
    location.hash = "#settings";
    mount();
    await screen.findByRole("heading", { name: "My details" });
    expect(scroll).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(document.body);
  });

  it("leaves the set-up of a tracker that is connected", async () => {
    const finished = mount({}, true);
    await screen.findByRole("heading", { name: `Set up ${PRODUCT_NAME}` });
    visit(SECTION);
    await onSection();
    expect(finished).toHaveBeenCalledTimes(1);
  });

  it("does not leave set-up while no tracker is connected", async () => {
    location.hash = SECTION;
    mount({ backend: null, source: null, schema: null });
    await screen.findByRole("heading", { name: `Set up ${PRODUCT_NAME}` });
    expect(scroll).not.toHaveBeenCalled();
  });
});
