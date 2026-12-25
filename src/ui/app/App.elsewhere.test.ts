// @vitest-environment happy-dom
import { render, screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fakeServices } from "@@/test/helpers/services";
import App from "./App.svelte";

describe("set-up for an Excel file that is not opened on this computer", () => {
  it("starts at the Excel choice and names the file", async () => {
    const stored = {
      backend: "excel-file",
      source: { name: "Job tracker.xlsx", id: "f1" },
      error: { code: "FileNotHere", message: "x" },
      rows: [],
      unknownLabels: [],
      loadedAt: null,
      stale: false,
      pendingWrites: 0,
      readOnly: false,
      schema: null,
    } as unknown as TrackerSnapshot;
    const services = fakeServices({
      snapshots: {
        read: vi.fn(async () => stored),
        subscribe: vi.fn(() => () => {}),
      },
    });
    render(App, { services, forceOnboarding: false } as never);
    expect(
      await screen.findByText(
        "Your tracker is the Excel file “Job tracker.xlsx”. Open it on this computer.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", {
        name: "Start a new tracker or use one you already have?",
      }),
    ).toBeTruthy();
  });
});
