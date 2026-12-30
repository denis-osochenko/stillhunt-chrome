// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fakeServices } from "@@/test/helpers/services";
import { clickButton, settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import App from "./App.svelte";

beforeEach(() => {
  location.hash = "";
});
afterEach(cleanup);

const file = (over: Partial<TrackerSnapshot> = {}) =>
  settingsSnap({
    backend: "excel-file",
    source: { name: "Jobs.xlsx", id: "f1" },
    ...over,
  });
function mount(s: TrackerSnapshot, forceOnboarding = false) {
  const rpc = vi.fn<(method: string) => Promise<TrackerSnapshot>>(
    async () => s,
  );
  const services = fakeServices({
    rpc: rpc as never,
    snapshots: { read: async () => s, subscribe: () => () => {} },
  });
  render(App, { services, forceOnboarding } as never);
  return { rpc, services };
}

it("Settings of an Excel tracker: no sheet, no account, Disconnect instead", async () => {
  mount(file());
  await screen.findByRole("heading", { name: "Tracker" });
  expect(screen.getByRole("heading", { name: "Disconnect" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Account" })).toBeNull();
  expect(screen.queryByText("Open sheet")).toBeNull();
  expect(document.body.textContent).toContain(
    "Saved in the Settings tab of your file, so every browser uses them.",
  );
  expect(document.body.textContent).toContain(
    "comes from the Categories tab in your file and",
  );
  expect(document.body.textContent).toContain(
    "Saved in your file; Chrome asks",
  );
  expect(document.body.textContent).toContain(
    "when a job needs a nudge. Saved in your file.",
  );
});

it("an open page keeps asking the worker about the file", async () => {
  const { rpc } = mount(file());
  await until(() => rpc.mock.calls.some((c) => c[0] === "tracker.poll"));
});

it("Set up again starts at the storage choice; Cancel comes back", async () => {
  mount(
    file({
      readOnly: true,
      error: { code: "FileProblem", message: "it can't be changed" },
    }),
  );
  await screen.findByRole("button", { name: "Set up again" });
  await clickButton("Set up again");
  await screen.findByRole("heading", {
    name: "Where should your tracker live?",
  });
  await clickButton("Cancel");
  await screen.findByRole("button", { name: "Set up again" });
});

it.each([false, true])(
  "a file this computer never opened goes to Create or open (forced: %s)",
  async (forced) => {
    mount(
      file({
        readOnly: true,
        schema: null,
        loadedAt: null,
        error: { code: "FileUnknown", message: "x" },
      }),
      forced,
    );
    await screen.findByText(
      "Your tracker is the Excel file “Jobs.xlsx”. Open it on this computer.",
    );
    expect(
      screen.getByRole("button", { name: "Open an existing tracker" }),
    ).toBeTruthy();
  },
);
