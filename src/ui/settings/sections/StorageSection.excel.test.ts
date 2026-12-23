// @vitest-environment happy-dom
import { fireEvent, screen, waitFor } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fakeExcelFiles, renderSection } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import StorageSection from "./StorageSection.svelte";

const excel = (over: Partial<TrackerSnapshot> = {}) =>
  settingsSnap({
    backend: "excel",
    source: { name: "Job tracker 2026-12.xlsx", id: "h1" },
    ...over,
  });

function storage(s: TrackerSnapshot) {
  const files = fakeExcelFiles();
  const rpc = vi.fn(async () => s);
  renderSection(
    StorageSection,
    { snapshot: s, onSwitch: vi.fn(), rpc },
    { files, rpc: rpc as never },
  );
  return { files, rpc };
}

describe("StorageSection for an Excel file", () => {
  it("names the file and its kind, with the folder hint and the notes", () => {
    storage(excel());
    expect(
      screen.getByText("The Excel file your jobs are kept in."),
    ).toBeTruthy();
    expect(screen.getByText("Job tracker 2026-12.xlsx")).toBeTruthy();
    expect(screen.getByText("· Excel file")).toBeTruthy();
    expect(
      screen.getByText("On your computer, in the folder where you saved it."),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Backup and sync are up to you. Keep the file in a folder your cloud storage syncs.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button", { name: "Reconnect" })).toBeNull();
    expect(screen.getByRole("button", { name: "Switch tracker" })).toBeTruthy();
  });

  it("allows the file again on Allow, inside the click", async () => {
    const s = excel({
      readOnly: true,
      stale: true,
      error: { code: "FileAccess", message: "x" },
    });
    const t = storage(s);
    await fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    await waitFor(() => expect(t.files.allowAccess).toHaveBeenCalledWith("h1"));
    expect(t.rpc).toHaveBeenCalledWith("tracker.reconnect", undefined);
  });

  it("states the file problem and offers Set up again", async () => {
    storage(
      excel({
        readOnly: true,
        error: {
          code: "FileNotExcel",
          message: "it isn't a readable Excel file",
        },
      }),
    );
    expect(screen.getByText(/Can't use/).textContent).toContain(
      "Can't use “Job tracker 2026-12.xlsx”: it isn't a readable Excel file.",
    );
    expect(screen.getByRole("button", { name: "Set up again" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
  });
});
