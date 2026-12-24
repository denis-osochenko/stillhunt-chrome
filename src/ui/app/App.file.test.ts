// @vitest-environment happy-dom
// The app shell with an Excel tracker: the watch, set-up again, another computer.
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fakeFileServices } from "@@/test/fakes/excel/files";
import { columnRows, fileSnap, stubWidth } from "@@/test/helpers/board";
import { fakeServices } from "@@/test/helpers/services";
import App from "./App.svelte";

beforeEach(() => {
  stubWidth(1400);
  location.hash = "#board";
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  location.hash = "";
});

function mount(s: TrackerSnapshot, files = fakeFileServices()) {
  const rpc = vi.fn(async () => s);
  const services = fakeServices({
    rpc: rpc as never,
    files,
    snapshots: { read: async () => s, subscribe: () => () => {} },
  });
  render(App, { services, forceOnboarding: false } as never);
  return { rpc, files, services };
}
const heading = () => screen.findByRole("heading", { level: 1 });

it("loads again when another program changes the file", async () => {
  let stamp: `ok:${string}` = "ok:1:1";
  const t = mount(
    fileSnap(columnRows()),
    fakeFileServices({ probe: async () => stamp }),
  );
  await screen.findByText("Acme");
  await new Promise((r) => setTimeout(r, 1100));
  t.rpc.mockClear();
  stamp = "ok:2:2";
  await waitFor(
    () => expect(t.rpc).toHaveBeenCalledWith("tracker.load", undefined),
    { timeout: 2000 },
  );
});

it("goes to set-up again from the board, without asking Google", async () => {
  const t = mount(fileSnap(columnRows(), "FileProblem"));
  (await screen.findByRole("link", { name: "Set up again" })).click();
  expect((await heading()).textContent).toBeTruthy();
  await waitFor(() => expect(screen.queryByText("Acme")).toBeNull());
  expect(t.services.auth.getToken).not.toHaveBeenCalled();
});

it("shows set-up when the file is on another computer", async () => {
  mount(
    fileSnap([], undefined, {
      error: { code: "FileNotHere", message: "not here" },
    }),
  );
  await waitFor(() =>
    expect(screen.queryByRole("main", { name: "Board" })).toBeNull(),
  );
});
