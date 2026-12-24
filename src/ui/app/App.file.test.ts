// @vitest-environment happy-dom
/** The page shell over an Excel tracker (Excel PRD §5–§8). */
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { excelSnapshot } from "@@/test/helpers/excel-snapshot";
import { fakeServices } from "@@/test/helpers/services";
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

const file = (problem?: Parameters<typeof excelSnapshot>[0]) =>
  settingsSnap(excelSnapshot(problem, { schema: settingsSnap().schema }));
const heading = (name: string) => screen.findByRole("heading", { name });

function mount(s: TrackerSnapshot) {
  const rpc = vi.fn(async (m: string) => (m === "tracker.check" ? null : s));
  render(App, {
    services: fakeServices({
      rpc: rpc as never,
      snapshots: { read: async () => s, subscribe: () => () => {} },
    }),
    forceOnboarding: false,
  } as never);
  return rpc;
}

describe("the pages of an Excel tracker", () => {
  it("opening a page reads the file", async () => {
    const rpc = mount(file());
    await heading("Tracker");
    await until(() =>
      expect(rpc).toHaveBeenCalledWith("tracker.refresh", undefined),
    );
    expect(rpc).not.toHaveBeenCalledWith("tracker.load", undefined);
  });

  it("Settings has no link to the file, and Disconnect in place of Account", async () => {
    mount(file());
    await heading("Disconnect");
    expect(screen.queryByRole("heading", { name: "Account" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Open sheet" })).toBeNull();
    const text = document.body.textContent.replace(/\s+/g, " ");
    for (const t of [
      "Saved in the Settings tab of your file, so every browser uses them.",
      "Column order and when a job needs a nudge. Saved in your file.",
      "Saved in your file; Chrome asks for access in each browser.",
      "from the Categories tab in your file",
    ])
      expect(text).toContain(t);
    expect(text).not.toMatch(/your sheet|Sign out|Google account/);
  });

  it("without access Settings is read-only and offers Allow", async () => {
    mount(file(["FileAccess"]));
    await screen.findByRole("button", { name: "Allow" });
    expect(screen.queryByRole("button", { name: "Add label" })).toBeNull();
  });

  it("Set up again on the board starts set-up at the storage choice; Cancel returns", async () => {
    location.hash = "#board";
    mount(file(["FileProblem", "it can't be changed"]));
    await fireEvent.click(
      await screen.findByRole("button", { name: "Set up again" }),
    );
    await heading("Where should your tracker live?");
    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await screen.findByRole("main", { name: "Board" });
  });

  it("a computer that never opened the file starts at Create or open", async () => {
    location.hash = "#board";
    mount(file(["FileNotHere"]));
    await screen.findByText(
      "Your tracker is the Excel file “Jobs.xlsx”. Open it on this computer.",
    );
    await heading("Start a new tracker or use one you already have?");
  });
});
