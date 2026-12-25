// @vitest-environment happy-dom
import { screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { renderSection } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import Settings from "./Settings.svelte";

/** An Excel file that Chrome has stopped giving access to: the worker shows it read-only. */
const fileSnap = (over: Partial<TrackerSnapshot> = {}): TrackerSnapshot =>
  settingsSnap({
    backend: "excel-file",
    source: { name: "Job tracker 2026-12.xlsx", id: "file1" },
    readOnly: true,
    stale: true,
    error: { code: "FileAccess", message: "Chrome needs a click." },
    ...over,
  });

function settings(snapshot: TrackerSnapshot) {
  renderSection(Settings, {
    snapshot,
    layoutChanged: [],
    onSwitch: vi.fn(),
    onDisconnected: vi.fn(),
  });
}

describe("Settings for an Excel file", () => {
  it("has no Open sheet link and no sheet link in the Tracker section", () => {
    settings(fileSnap());
    expect(screen.queryByRole("link", { name: /Open sheet/ })).toBeNull();
    expect(
      screen.queryByRole("link", { name: "Job tracker 2026-12.xlsx" }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: /← Board/ })).toBeTruthy();
  });

  it("with the file unreadable, no form control can write to it", () => {
    settings(
      fileSnap({
        error: { code: "FileLocked", message: "another program is using it" },
        pendingWrites: 1,
        waitingWrites: 1,
      }),
    );
    // Job sites switches set this browser's access, not the file: they stay on.
    const fields = [
      ...document.querySelectorAll("select, input, textarea"),
    ].filter((el) => !(el as HTMLInputElement).matches('[role="switch"]'));
    expect(fields).toEqual([]);
    expect(screen.queryByRole("button", { name: /Reconnect/ })).toBeNull();
  });

  it("the same page for a readable Google Sheet has form controls to test", () => {
    settings(settingsSnap());
    expect(
      document.querySelectorAll("select, input, textarea").length,
    ).toBeGreaterThan(0);
  });
});
