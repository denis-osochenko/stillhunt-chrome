// @vitest-environment happy-dom
import { PRODUCT_NAME } from "@/config";
import { cleanup, screen, within } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { FILE_NOTES } from "@/ui/shared/tracker-words";
import { fakeFileServices, renderSection } from "@@/test/helpers/services";
import { clickButton, settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import Settings from "./Settings.svelte";

afterEach(() => cleanup());

const NAME = "Job tracker 2026-12.xlsx";
const file = (over: Partial<TrackerSnapshot> = {}) =>
  settingsSnap({
    backend: "excel",
    source: { name: NAME, id: "f1" },
    ...over,
  });

function mount(snapshot: TrackerSnapshot = file(), files = fakeFileServices()) {
  const props = {
    snapshot,
    layoutChanged: [],
    onSwitch: vi.fn(),
    onDisconnected: vi.fn(),
    rpc: vi.fn(async () => file()),
    signOut: vi.fn(async () => {}),
  };
  renderSection(Settings, props, { files });
  return { ...props, files };
}

const tracker = () => within(screen.getByRole("region", { name: "Tracker" }));
const button = (name: string | RegExp) =>
  screen.queryByRole("button", { name });

describe("Settings, Excel file", () => {
  it("names the file as text, with its type, hint and notes", () => {
    mount();
    const name = tracker().getByText(NAME);
    expect(name.closest("a")).toBeNull();
    expect(name.getAttribute("title")).toBe(NAME);
    expect(tracker().getByText("· Excel file")).toBeTruthy();
    for (const text of [
      "On your computer, in the folder where you saved it.",
      "Backup and sync are up to you. Keep the file in a folder your cloud storage syncs.",
      "The Excel file your jobs are kept in.",
      ...FILE_NOTES,
    ])
      expect(tracker().getByText(text)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Open sheet" })).toBeNull();
  });

  it("says file, not sheet, and nothing of Google", () => {
    mount();
    const page = document.body.textContent?.replace(/\s+/g, " ") ?? "";
    for (const text of [
      "Saved in the Settings tab of your file, so every browser uses them.",
      "Column order and when a job needs a nudge. Saved in your file.",
      "Saved in your file; Chrome asks for access in each browser.",
      "from the Categories tab in your file",
    ])
      expect(page).toContain(text);
    expect(page).not.toMatch(/Google|sheet/i);
  });

  it("Switch tracker works", async () => {
    const p = mount();
    await clickButton("Switch tracker");
    expect(p.onSwitch).toHaveBeenCalled();
  });

  it("Disconnect forgets the file without a Google sign-out", async () => {
    const p = mount();
    expect(
      screen.getByText(
        `${PRODUCT_NAME} forgets this file. The file itself is not changed.`,
      ),
    ).toBeTruthy();
    expect(button("Sign out and disconnect")).toBeNull();
    expect(screen.getByRole("heading", { name: "Disconnect" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Account" })).toBeNull();
    await clickButton("Disconnect");
    await until(() => expect(p.onDisconnected).toHaveBeenCalled());
    expect(p.rpc).toHaveBeenCalledWith("tracker.disconnect", undefined);
    expect(p.signOut).not.toHaveBeenCalled();
  });

  it("without access: the notice and Allow, which asks in the click and reads again", async () => {
    const p = mount(
      file({
        readOnly: true,
        error: { code: "AccessNeeded", message: "raw" },
      }),
    );
    const notice = tracker().getByText(
      `Allow access to “${NAME}” to see the latest copy and make changes.`,
    );
    expect(notice.closest('[role="status"]')).not.toBeNull();
    expect(screen.queryByText("raw")).toBeNull();
    expect(button("Add label")).toBeNull();
    expect(button("Reconnect")).toBeNull();
    expect(screen.queryByText(/view-only/i)).toBeNull();
    void clickButton("Allow");
    expect(p.files.requestAccess).toHaveBeenCalledWith("f1");
    await until(() =>
      expect(p.rpc).toHaveBeenCalledWith("tracker.refresh", undefined),
    );
  });

  it("a file problem: the reason once, Set up again, no write controls", async () => {
    const reason = `Can't use “${NAME}”: it can't be changed.`;
    const p = mount(
      file({
        readOnly: true,
        loadedAt: new Date(2026, 11, 25, 14, 2).getTime(),
        error: { code: "FileProblem", message: reason },
      }),
    );
    expect(
      tracker().getAllByText(new RegExp("it can't be changed")),
    ).toHaveLength(1);
    expect(
      tracker().getByText(`${reason} Showing the copy from 14:02.`),
    ).toBeTruthy();
    expect(button("Add label")).toBeNull();
    expect(button("Reconnect")).toBeNull();
    await clickButton("Set up again");
    expect(p.onSwitch).toHaveBeenCalled();
  });
});
