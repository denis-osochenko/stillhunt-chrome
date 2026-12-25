// @vitest-environment happy-dom
import { render, screen } from "@testing-library/svelte";
import { expect, it, vi } from "vitest";
import { fakeSiteServices } from "@@/test/helpers/services";
import App from "./App.svelte";
import { chooseGoogleCard } from "@@/test/helpers/onboarding";
import { fakeFileServices } from "@@/test/fakes/excel/files";

it("a stored snapshot of a tracker that is no longer connected lands on sign-in when the worker says NotConfigured", async () => {
  const stored = {
    backend: "google-sheets",
    source: { name: "Job tracker", id: "gone" },
    schema: null,
    rows: [],
    unknownLabels: [],
    loadedAt: 1,
    stale: false,
    pendingWrites: 0,
  };
  const notConfigured = {
    backend: null,
    source: null,
    schema: null,
    rows: [],
    unknownLabels: [],
    loadedAt: 1,
    stale: false,
    pendingWrites: 0,
    error: { code: "NotConfigured", message: "No tracker is connected yet." },
  };
  const services = {
    rpc: vi.fn(async () => notConfigured),
    auth: {
      // Signed out: the silent check rejects, the interactive call succeeds.
      getToken: vi.fn(async (interactive: boolean) => {
        if (!interactive) throw new Error("signed out");
        return "tok";
      }),
      signOut: vi.fn(),
    },
    pick: { spreadsheet: vi.fn(), folder: vi.fn() },
    health: { read: async () => [], subscribe: () => () => {} },
    sites: fakeSiteServices(),
    files: fakeFileServices(),
    about: { version: "1.0.0", privacyUrl: "", issuesUrl: "" },
    snapshots: {
      read: vi.fn(async () => stored),
      subscribe: vi.fn(() => () => {}),
    },
  };
  render(App, { services, forceOnboarding: false } as never);
  await chooseGoogleCard();
  expect(
    await screen.findByRole("button", { name: /Sign in with Google/ }),
  ).toBeTruthy();
  expect(services.rpc).toHaveBeenCalledWith("tracker.load", undefined);
});
