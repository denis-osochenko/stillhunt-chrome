// @vitest-environment happy-dom
import { screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { BACKUP_NOTE, FILE_NOTES } from "@/ui/shared/files/notes";
import { fakeFiles, renderSection } from "@@/test/helpers/services";
import { clickButton, settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import FileTrackerSection from "./FileTrackerSection.svelte";

const file = (over: Partial<TrackerSnapshot> = {}) =>
  settingsSnap({
    backend: "excel-file",
    source: { name: "Jobs.xlsx", id: "f1" },
    ...over,
  });
function mount(over: Record<string, unknown> = {}, files = fakeFiles()) {
  const props = {
    snapshot: file(),
    onSwitch: vi.fn(),
    rpc: vi.fn(async () => file()),
    ...over,
  };
  renderSection(FileTrackerSection as never, props, { files });
  return props;
}

describe("FileTrackerSection", () => {
  it("names the file and its type, with the advice and no link", () => {
    mount();
    expect(screen.getByRole("heading", { name: "Tracker" })).toBeTruthy();
    expect(
      screen.getByText("The Excel file your jobs are kept in."),
    ).toBeTruthy();
    expect(document.querySelector(".name")?.textContent).toBe(
      "Jobs.xlsx · Excel file",
    );
    expect(
      screen.getByText(/On your computer, in the folder where you saved it\./),
    ).toBeTruthy();
    for (const note of [BACKUP_NOTE, ...FILE_NOTES])
      expect(screen.getByText(note)).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button", { name: "Set up again" })).toBeNull();
  });

  it("Refresh reads the file again; Switch starts set-up", async () => {
    const p = mount();
    await clickButton("Refresh");
    expect(p.rpc).toHaveBeenCalledWith("tracker.refresh", undefined);
    await clickButton("Switch tracker");
    expect(p.onSwitch).toHaveBeenCalledTimes(1);
  });

  it("a failed Refresh is reported", async () => {
    mount({
      rpc: vi.fn(async () => {
        throw new Error("boom");
      }),
    });
    await clickButton("Refresh");
    await until(() =>
      screen.getByRole("alert").textContent?.includes("went wrong"),
    );
  });

  it("without access offers Allow; any other problem Set up again", async () => {
    const files = fakeFiles();
    const p = mount(
      {
        snapshot: file({
          readOnly: true,
          error: { code: "FileAccess", message: "x" },
        }),
      },
      files,
    );
    await clickButton("Allow");
    expect(files.ask).toHaveBeenCalledWith("f1");
    await until(() => p.rpc.mock.calls.length === 1);
  });

  it("shows the reason of a problem", async () => {
    const p = mount({
      snapshot: file({
        readOnly: true,
        loadedAt: null,
        error: { code: "FileProblem", message: "it can't be changed" },
      }),
    });
    expect(
      screen.getByText("Can't use “Jobs.xlsx”: it can't be changed."),
    ).toBeTruthy();
    await clickButton("Set up again");
    expect(p.onSwitch).toHaveBeenCalledTimes(1);
  });
});
