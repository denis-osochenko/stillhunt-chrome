// @vitest-environment happy-dom
// excel PRD §6 and §8 in Settings.
import { cleanup, screen, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { PRODUCT_NAME } from "@/config";
import { fakeFileServices } from "@@/test/fakes/excel/files";
import { renderSection } from "@@/test/helpers/services";
import {
  clickButton,
  fileSettingsSnap,
  settingsSnap,
} from "@@/test/helpers/settings";
import type { Services } from "@/ui/shared/services";
import Settings from "./Settings.svelte";

afterEach(() => cleanup());

function mount(snapshot: TrackerSnapshot, over: Partial<Services> = {}) {
  const rpc = vi.fn(async () => snapshot);
  const signOut = vi.fn(async () => {});
  const onSwitch = vi.fn();
  const onDisconnected = vi.fn();
  renderSection(
    Settings as never,
    {
      snapshot,
      layoutChanged: [],
      onSwitch,
      onDisconnected,
      rpc: rpc as never,
      signOut,
    },
    over,
  );
  return { rpc, signOut, onSwitch, onDisconnected };
}
const text = () => document.body.textContent?.replace(/\s+/g, " ") ?? "";
const WRITERS = [/^Add$/, /History/];

describe("Settings of a file", () => {
  it("names the file as text, says where it is and what to know", () => {
    mount(fileSettingsSnap());
    expect(screen.getByTitle("Job tracker.xlsx").tagName).toBe("STRONG");
    expect(text()).toContain("Job tracker.xlsx · Excel file");
    expect(text()).toContain(
      "On your computer, in the folder where you saved it.",
    );
    expect(text()).toContain(
      "Backup and sync are up to you. Keep the file in a folder your cloud storage syncs.",
    );
    expect(text()).toContain("Allow on every visit");
    expect(screen.queryByRole("link", { name: "Open sheet" })).toBeNull();
    expect(screen.queryByRole("link", { name: /Job tracker/ })).toBeNull();
  });

  it("says file wherever it spoke of the sheet", () => {
    mount(fileSettingsSnap());
    for (const line of [
      "The Excel file your jobs are kept in.",
      "Saved in the Settings tab of your file, so every browser uses them.",
      "Column order and when a job needs a nudge. Saved in your file.",
      "Saved in your file; Chrome asks for access in each browser.",
      "from the Categories tab in your file",
    ])
      expect(text()).toContain(line);
    // "Google Sheets" may still be named; "your sheet" may not.
    expect(text()).not.toMatch(/your sheet|Google Sheet\b|spreadsheet/);
  });

  it("keeps the sheet's words for a Sheet", () => {
    mount(settingsSnap());
    expect(text()).toContain("The Google Sheet your jobs are kept in.");
    expect(text()).toContain("Saved in your sheet; Chrome asks");
    expect(screen.getByRole("link", { name: "Open sheet" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Account" })).toBeTruthy();
  });

  it("disconnects without touching Google", async () => {
    const t = mount(fileSettingsSnap());
    expect(screen.getByRole("heading", { name: "Disconnect" })).toBeTruthy();
    expect(text()).toContain(
      `${PRODUCT_NAME} forgets this file. The file itself is not changed.`,
    );
    await clickButton("Disconnect");
    await waitFor(() => expect(t.onDisconnected).toHaveBeenCalled());
    expect(t.rpc).toHaveBeenCalledWith("tracker.disconnect", undefined);
    expect(t.signOut).not.toHaveBeenCalled();
  });

  it("is read-only without access and asks in the click", async () => {
    const files = fakeFileServices();
    const t = mount(fileSettingsSnap("FileAccess"), { files });
    expect(text()).toContain(
      "Allow access to “Job tracker.xlsx” to see the latest copy and make changes.",
    );
    expect(text()).not.toContain("view-only");
    for (const name of WRITERS)
      expect(screen.queryByRole("button", { name })).toBeNull();
    for (const site of screen.getAllByRole("switch"))
      expect((site as HTMLInputElement).disabled).toBe(true);
    await clickButton("Allow");
    expect(files.request).toHaveBeenCalledWith("f1");
    await waitFor(() =>
      expect(t.rpc).toHaveBeenCalledWith("tracker.refresh", undefined),
    );
  });

  it("says why the file can't be used, with set-up again", async () => {
    const t = mount(fileSettingsSnap("FileProblem"));
    const alerts = screen.getAllByRole("alert").map((a) => a.textContent ?? "");
    expect(
      alerts.filter((a) => a.includes("it can't be changed")),
    ).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Reconnect" })).toBeNull();
    screen.getByRole("link", { name: "Set up again" }).click();
    expect(t.onSwitch).toHaveBeenCalled();
    await clickButton("Refresh");
    expect(t.rpc).toHaveBeenCalledWith("tracker.refresh", undefined);
  });
});
