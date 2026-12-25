// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TrackerError } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { until } from "@@/test/helpers/until";
import { fakeServices } from "@@/test/helpers/services";
import {
  clickButton,
  doneOutcome,
  settingsSnap,
} from "@@/test/helpers/settings";
import App from "./App.svelte";

// The page view comes from the hash; each test starts on Settings.
beforeEach(() => {
  location.hash = "";
});
afterEach(cleanup);

const SETUP_HEADING = "Where should your tracker live?";
const CHOOSE_HEADING = "Start a new tracker or use one you already have?";

/** A connected Excel tracker whose file is gone: the board shows the notice. */
const missingFile = settingsSnap({
  backend: "excel-file",
  source: { name: "Job tracker.xlsx", id: "f1" },
  error: { code: "FileMissing", message: "x" },
});

const notConfigured = settingsSnap({
  backend: null,
  source: null,
  schema: null,
  error: { code: "NotConfigured", message: "No tracker is connected yet." },
});

/** Renders the page on `first` with the rpc answering `done` for writes. */
function page(first: TrackerSnapshot | null, rpc = defaultRpc(first)) {
  render(App, {
    services: fakeServices({
      rpc: rpc as never,
      snapshots: {
        read: vi.fn(async () => first),
        subscribe: vi.fn(() => () => {}),
      },
    }),
    forceOnboarding: false,
  } as never);
  return rpc;
}

function defaultRpc(first: TrackerSnapshot | null) {
  return vi.fn(async (m: string): Promise<unknown> =>
    m === "tracker.load" ? (first ?? notConfigured) : doneOutcome(),
  );
}

/** Asks the open page for set-up, the way the popup does: a hash change. */
function requestSetup() {
  location.hash = "#setup";
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

/** The Settings bar: the page shows the Settings view. */
const onSettings = () =>
  until(() =>
    expect(screen.getByRole("banner").textContent).toContain("Settings"),
  );

const shows = (text: string) =>
  until(() => expect(screen.getByRole("heading", { name: text })).toBeTruthy());

describe("a request for set-up from the popup", () => {
  it("shows set-up from its first step and puts #settings back in the address", async () => {
    page(settingsSnap());
    await onSettings();
    requestSetup();
    await shows(SETUP_HEADING);
    expect(location.hash).toBe("#settings");
  });

  it("Cancel returns to Settings, and a second request shows set-up again", async () => {
    page(missingFile);
    await onSettings();
    requestSetup();
    await shows(SETUP_HEADING);
    await clickButton(/Cancel/);
    await until(() =>
      expect(screen.queryByRole("heading", { name: SETUP_HEADING })).toBeNull(),
    );
    requestSetup();
    await shows(SETUP_HEADING);
  });

  it("a page on the Done step goes back to the storage choice", async () => {
    // The Google Sheets switch with pending writes reaches the Done step (as in App.settings.test).
    const rpc = defaultRpc(settingsSnap({ pendingWrites: 4 }));
    let signedIn = false;
    rpc.mockImplementation(async (m: string, params?: unknown) => {
      if (m === "tracker.load") return settingsSnap({ pendingWrites: 4 });
      if (m === "tracker.inspect")
        return {
          tab: "Tracker",
          isTracker: true,
          missingColumns: [],
          missingTabs: [],
          dataRows: 0,
          canEdit: true,
        };
      if (m === "tracker.open") {
        if (!(params as { discardPending?: boolean }).discardPending)
          throw new TrackerError("PendingWrites", "pending");
        return settingsSnap({ source: { name: "Other", id: "sheet2" } });
      }
      return doneOutcome();
    });
    const services = fakeServices({
      rpc: rpc as never,
      auth: {
        // Signed out until the interactive call succeeds, so the flow shows Sign in.
        getToken: vi.fn(async (interactive: boolean) => {
          if (interactive) signedIn = true;
          else if (!signedIn)
            throw new TrackerError("AuthExpired", "signed out");
          return "tok";
        }),
        signOut: vi.fn(async () => {}),
      },
      pick: {
        spreadsheet: vi.fn(async () => ({ fileId: "f1", name: "Other" })),
        folder: vi.fn(),
      },
      snapshots: {
        read: vi.fn(async () => settingsSnap({ pendingWrites: 4 })),
        subscribe: vi.fn(() => () => {}),
      },
    });
    render(App, { services, forceOnboarding: false } as never);
    await fireEvent.click(
      await until(() => screen.getByRole("button", { name: /Switch/ })),
    );
    await clickButton(/^Google Sheets/);
    await clickButton(/Sign in/);
    await clickButton(/Open an existing tracker/);
    await until(() =>
      screen.getByRole("button", { name: /Discard and continue/ }),
    );
    await clickButton(/Discard and continue/);
    await clickButton("Continue");
    await until(() => screen.getByText("All set"));
    requestSetup();
    await shows(SETUP_HEADING);
  });

  it("an unconfigured page in the middle of set-up keeps its step", async () => {
    page(notConfigured);
    await until(() => clickButton(/^Excel file/));
    await shows(CHOOSE_HEADING);
    requestSetup();
    await tick();
    expect(location.hash).toBe("#settings");
    expect(screen.getByRole("heading", { name: CHOOSE_HEADING })).toBeTruthy();
  });

  it("a page opened directly with #setup shows set-up after its load", async () => {
    location.hash = "#setup";
    page(missingFile);
    await shows(SETUP_HEADING);
    expect(location.hash).toBe("#settings");
  });
});
