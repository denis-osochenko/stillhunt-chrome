// @vitest-environment happy-dom
/** excel LLD §9: the page shell over an Excel tracker. */
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { snap } from "@@/test/helpers/board";
import { fakeServices } from "@@/test/helpers/services";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import App from "./App.svelte";

const excel = (over: Partial<TrackerSnapshot> = {}): TrackerSnapshot =>
  snap([], {
    backend: "excel",
    source: { id: "f1", name: "Jobs.xlsx" },
    ...over,
  });

function mount(s: TrackerSnapshot) {
  const rpc = vi.fn(async () => s);
  const services = fakeServices({
    rpc: rpc as never,
    snapshots: { read: async () => s, subscribe: () => () => {} },
  });
  render(App, { services, forceOnboarding: false } as never);
  return rpc;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  location.hash = "";
});

describe("App over an Excel file", () => {
  it("watches the file while it is open", async () => {
    vi.useFakeTimers();
    const rpc = mount(excel());
    await vi.advanceTimersByTimeAsync(2500);
    expect(
      rpc.mock.calls.filter((c) => (c as unknown[])[0] === "tracker.check"),
    ).toHaveLength(2);
  });

  it("shows set-up when this computer has not opened the file", async () => {
    mount(
      excel({
        error: {
          code: "FileNotHere",
          message:
            "Your tracker is the Excel file “Jobs.xlsx”. Open it on this computer.",
        },
      }),
    );
    expect(await screen.findByText(/^Set up /)).toBeTruthy();
    // At Create or open, not at the storage choice.
    expect(
      screen.getByText(
        "Your tracker is the Excel file “Jobs.xlsx”. Open it on this computer.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Open an existing tracker" }),
    ).toBeTruthy();
  });

  it("starts set-up from Set up again on the board", async () => {
    location.hash = "#board";
    mount(
      excel({
        error: { code: "FileProblem", message: "Can't use “Jobs.xlsx”: x." },
      }),
    );
    await fireEvent.click(
      await screen.findByRole("link", { name: "Set up again" }),
    );
    expect(await screen.findByText(/^Set up /)).toBeTruthy();
  });
});
