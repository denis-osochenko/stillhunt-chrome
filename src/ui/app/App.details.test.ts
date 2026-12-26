// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fakeServices } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import App from "./App.svelte";

afterEach(() => {
  cleanup();
  location.hash = "";
});

function page(snapshot: TrackerSnapshot) {
  const services = fakeServices({
    rpc: vi.fn(async () => snapshot) as never,
    snapshots: { read: async () => snapshot, subscribe: () => () => {} },
  });
  render(App, { services, forceOnboarding: false } as never);
}

const focused = () =>
  until(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { name: "My details" }),
    ),
  );
const ask = () => {
  location.hash = "#settings/my-details";
  window.dispatchEvent(new HashChangeEvent("hashchange"));
};

describe("Options: a request for My details", () => {
  it("shows the section for a new page's address and puts the address back", async () => {
    location.hash = "#settings/my-details";
    page(settingsSnap({ details: [] }));
    await focused();
    expect(location.hash).toBe("#settings");
  });

  it("answers again on an open page, from the board too", async () => {
    location.hash = "#board";
    page(settingsSnap({ details: [] }));
    ask();
    await focused();
    (document.activeElement as HTMLElement).blur();
    ask();
    await focused();
  });
});
