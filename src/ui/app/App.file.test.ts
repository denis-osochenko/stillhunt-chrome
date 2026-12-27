// @vitest-environment happy-dom
import { render, screen } from "@testing-library/svelte";
import { beforeEach, expect, it, vi } from "vitest";
import {
  ABOUT,
  EXCEL,
  fakeFiles,
  fakeSiteServices,
} from "@@/test/helpers/services";
import { clickButton, settingsSnap } from "@@/test/helpers/settings";
import App from "./App.svelte";

const broken = settingsSnap({
  ...EXCEL,
  readOnly: true,
  stale: true,
  error: { code: "FileMissing", message: "it was moved, renamed or deleted" },
});

function mount() {
  render(App, {
    props: {
      forceOnboarding: false,
      services: {
        rpc: vi.fn(async () => broken) as never,
        auth: { getToken: vi.fn(), signOut: vi.fn() } as never,
        pick: { spreadsheet: vi.fn(), folder: vi.fn() },
        files: fakeFiles(),
        health: { read: async () => [], subscribe: () => () => {} },
        about: ABOUT,
        sites: fakeSiteServices(),
        snapshots: { read: async () => broken, subscribe: () => () => {} },
      },
    },
  });
}

beforeEach(() => {
  location.hash = "";
});

// Excel storage PRD §7.2.
it.each(["#board", "#settings"])(
  "Set up again on %s opens set-up at the storage choice",
  async (hash) => {
    location.hash = hash;
    mount();
    await screen.findByText(/it was moved, renamed or deleted/);
    await clickButton("Set up again");
    expect(
      await screen.findByRole("heading", {
        name: "Where should your tracker live?",
      }),
    ).toBeTruthy();
  },
);
