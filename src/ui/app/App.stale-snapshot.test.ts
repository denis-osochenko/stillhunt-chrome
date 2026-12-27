// @vitest-environment happy-dom
import { fireEvent, render, screen } from "@testing-library/svelte";
import { expect, it, vi } from "vitest";
import {
  fakeFiles,
  fakeServices,
  fakeSiteServices,
} from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import App from "./App.svelte";

it("a stored snapshot of a tracker that is no longer connected lands on set-up when the worker says NotConfigured", async () => {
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
    files: fakeFiles(),
    health: { read: async () => [], subscribe: () => () => {} },
    sites: fakeSiteServices(),
    about: { version: "1.0.0", privacyUrl: "", issuesUrl: "" },
    snapshots: {
      read: vi.fn(async () => stored),
      subscribe: vi.fn(() => () => {}),
    },
  };
  render(App, { services, forceOnboarding: false } as never);
  await fireEvent.click(
    await screen.findByRole("button", { name: /^Google Sheets/ }),
  );
  expect(
    await screen.findByRole("button", { name: /Sign in with Google/ }),
  ).toBeTruthy();
  expect(services.rpc).toHaveBeenCalledWith("tracker.load", undefined);
});

it("a tracker file of another computer starts set-up at create or open", async () => {
  const snapshot = settingsSnap({
    backend: "excel",
    source: { id: "x1", name: "Jobs.xlsx" },
    error: { code: "FileElsewhere", message: "it was opened elsewhere" },
  });
  const services = fakeServices({
    rpc: vi.fn(async () => snapshot) as never,
    snapshots: { read: async () => snapshot, subscribe: () => () => {} },
  });
  render(App, { services, forceOnboarding: false } as never);
  expect(
    await screen.findByRole("button", { name: /^Open an existing tracker/ }),
  ).toBeTruthy();
  expect(screen.getByRole("status").textContent).toContain("“Jobs.xlsx”");
  expect(services.auth.getToken).not.toHaveBeenCalled();
});

const none = () =>
  settingsSnap({
    backend: null,
    source: null,
    schema: null,
    loadedAt: null,
    error: { code: "NotConfigured", message: "No tracker is connected yet." },
  });
const elsewhere = () =>
  settingsSnap({
    backend: "excel",
    source: { id: "f1", name: "Jobs.xlsx" },
    loadedAt: null,
    error: { code: "FileElsewhere", message: "it was opened elsewhere" },
  });

// The settings of the Chrome profile can arrive after the first look at them.
it.each(["the first fresh read", "a push while set-up is open"])(
  "the tracker file of another computer that is known only from %s keeps its ID",
  async (from) => {
    const pushed = from.startsWith("a push");
    let push: (s: TrackerSnapshot) => void = () => {};
    const files = fakeFiles();
    const services = fakeServices({
      rpc: vi.fn(async () => (pushed ? none() : elsewhere())) as never,
      files,
      snapshots: {
        read: async () => none(),
        subscribe: (f) => {
          push = f;
          return () => {};
        },
      },
    });
    render(App, { services, forceOnboarding: false } as never);
    if (pushed) {
      await screen.findByRole("button", { name: /^Google Sheets/ });
      push(elsewhere());
    }
    const open = await screen.findByRole("button", {
      name: /^Open an existing tracker/,
    });
    expect(screen.getByRole("status").textContent).toContain("“Jobs.xlsx”");
    await fireEvent.click(open);
    expect(files.pickExisting).toHaveBeenCalledWith({
      id: "f1",
      name: "Jobs.xlsx",
    });
  },
);

it("Back from there stays at the storage choice when the same state is published again", async () => {
  let push: (s: TrackerSnapshot) => void = () => {};
  const services = fakeServices({
    rpc: vi.fn(async () => elsewhere()) as never,
    snapshots: {
      read: async () => null,
      subscribe: (f) => {
        push = f;
        return () => {};
      },
    },
  });
  render(App, { services, forceOnboarding: false } as never);
  await fireEvent.click(await screen.findByRole("button", { name: "Back" }));
  await screen.findByRole("button", { name: /^Google Sheets/ });
  push(elsewhere());
  await new Promise((r) => setTimeout(r, 0));
  expect(screen.getByRole("button", { name: /^Google Sheets/ })).toBeTruthy();
});
