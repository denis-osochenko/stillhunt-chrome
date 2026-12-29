// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fakeFileServices, fakeServices } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import App from "./App.svelte";

beforeEach(() => {
  location.hash = "";
});
afterEach(() => {
  cleanup();
  location.hash = "";
});

const excel = (over: Partial<TrackerSnapshot> = {}) =>
  settingsSnap({
    backend: "excel",
    source: { name: "Jobs.xlsx", id: "f1" },
    fileStamp: "1:1",
    ...over,
  });
const broken = () =>
  excel({
    readOnly: true,
    error: {
      code: "FileProblem",
      message: "x",
      problem: { kind: "missing" },
    },
  });

function mount(s: TrackerSnapshot) {
  const rpc = vi.fn(async () => s);
  const files = fakeFileServices();
  const view = render(App, {
    services: fakeServices({
      rpc: rpc as never,
      files,
      snapshots: { read: async () => s, subscribe: () => () => {} },
    }),
    forceOnboarding: false,
  } as never);
  const loads = () =>
    rpc.mock.calls.filter((c) => (c as unknown[])[0] === "tracker.load").length;
  return { loads, files, view };
}

const setup = () =>
  screen.queryByRole("heading", { name: `Set up ${PRODUCT_NAME}` });

describe("App with an Excel tracker", () => {
  it("loads again when the page becomes visible and watches the file until it closes", async () => {
    const p = mount(excel());
    await screen.findByRole("heading", { name: "Tracker" });
    await until(() => expect(p.loads()).toBe(1));
    document.dispatchEvent(new Event("visibilitychange"));
    await until(() => expect(p.loads()).toBe(2));
    p.view.unmount();
    document.dispatchEvent(new Event("visibilitychange"));
    expect(p.loads()).toBe(2);
  });

  it("shows set-up for a file this computer never opened", async () => {
    location.hash = "#board";
    mount(
      excel({
        readOnly: true,
        error: { code: "FileElsewhere", message: "x" },
      }),
    );
    await until(() => expect(setup()).toBeTruthy());
    expect(
      await screen.findByText(
        "Your tracker is the Excel file “Jobs.xlsx”. Open it on this computer.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("main", { name: "Board" })).toBeNull();
  });

  it("names the file also when the browser had stored that there is no tracker", async () => {
    location.hash = "#board";
    const stored = settingsSnap({ backend: null, source: null });
    const fresh = excel({
      readOnly: true,
      error: { code: "FileElsewhere", message: "x" },
      loadedAt: Date.now(),
    });
    let answer: (s: TrackerSnapshot) => void = () => undefined;
    render(App, {
      services: fakeServices({
        rpc: vi.fn(() => new Promise((resolve) => (answer = resolve))) as never,
        files: fakeFileServices(),
        snapshots: { read: async () => stored, subscribe: () => () => {} },
      }),
      forceOnboarding: false,
    } as never);
    await screen.findByText("Where should your tracker live?");
    answer(fresh);
    expect(
      await screen.findByText(
        "Your tracker is the Excel file “Jobs.xlsx”. Open it on this computer.",
      ),
    ).toBeTruthy();
  });

  it.each(["#board", "#settings"])(
    "Set up again on %s opens set-up, which can be cancelled",
    async (hash) => {
      location.hash = hash;
      mount(broken());
      await fireEvent.click(
        await screen.findByRole("link", { name: "Set up again" }),
      );
      await until(() => expect(setup()).toBeTruthy());
      expect(
        screen.getByRole("heading", { name: /Where should your tracker live/ }),
      ).toBeTruthy();
      expect(screen.getByText(/^Your current tracker stays/)).toBeTruthy();
      await fireEvent.click(
        await screen.findByRole("button", { name: "Cancel" }),
      );
      await screen.findByRole("link", { name: "Set up again" });
      expect(setup()).toBeNull();
    },
  );
});
