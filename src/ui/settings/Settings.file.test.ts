// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { PRODUCT_NAME } from "@/config";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { EXCEL, fakeFiles, renderSection } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import Settings from "./Settings.svelte";

beforeEach(() => fakeBrowser.reset());
afterEach(cleanup);

const excel = (over: Partial<TrackerSnapshot> = {}) =>
  settingsSnap({ ...EXCEL, ...over });
const broken = (code = "FileBusy", over: Partial<TrackerSnapshot> = {}) =>
  excel({
    readOnly: true,
    error: { code: code as never, message: "it can't be changed" },
    ...over,
  });

function mount(snapshot: TrackerSnapshot) {
  const props = {
    snapshot,
    layoutChanged: [],
    onSwitch: vi.fn(),
    onDisconnected: vi.fn(),
    rpc: vi.fn(async () => snapshot),
    signOut: vi.fn(async () => {}),
  };
  const files = fakeFiles();
  renderSection(Settings as never, props, { files });
  return { ...props, files };
}

const text = () => document.body.textContent?.replace(/\s+/g, " ") ?? "";
const button = (name: string | RegExp) =>
  screen.queryByRole("button", { name });

describe.each([
  {
    kind: "Excel",
    snapshot: excel,
    word: "file",
    tracker: "The Excel file your jobs are kept in.",
  },
  {
    kind: "Google Sheets",
    snapshot: () => settingsSnap(),
    word: "sheet",
    tracker: "The Google Sheet your jobs are kept in.",
  },
])("Settings wording: $kind", (c) => {
  it("speaks about the tracker by its kind", () => {
    mount(c.snapshot());
    for (const s of [
      c.tracker,
      `Saved in the Settings tab of your ${c.word}, so every browser uses them.`,
      `Column order and when a job needs a nudge. Saved in your ${c.word}.`,
      `Saved in your ${c.word}; Chrome asks for access in each browser.`,
      `from the Categories tab in your ${c.word} and tints`,
    ])
      expect(text()).toContain(s);
    expect(!!screen.queryByRole("link", { name: "Open sheet" })).toBe(
      c.word === "sheet",
    );
  });
});

describe("Settings with an Excel tracker", () => {
  it("shows the file, the notes, Switch and Disconnect, no account", async () => {
    const p = mount(excel());
    for (const s of [
      "Jobs 2026.xlsx · Excel file",
      "On your computer, in the folder where you saved it.",
      "Backup and sync are up to you. Keep the file in a folder your cloud storage syncs.",
      "Chrome may ask for access to this file again. If it offers “Allow on every visit”, choose it.",
      `Don't edit this file in Excel while you use ${PRODUCT_NAME}. Changes made in both at the same time can be lost.`,
      "On another computer, wait for your cloud storage to finish syncing, then open the same file there.",
      `${PRODUCT_NAME} forgets this file. The file itself is not changed.`,
    ])
      expect(text()).toContain(s);
    expect(screen.queryByRole("link", { name: /Jobs 2026/ })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Account" })).toBeNull();
    expect(button("Set up again")).toBeNull();
    await fireEvent.click(
      screen.getByRole("button", { name: "Switch tracker" }),
    );
    expect(p.onSwitch).toHaveBeenCalled();
    await fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    await until(() => expect(p.onDisconnected).toHaveBeenCalled());
    expect(p.rpc).toHaveBeenCalledWith("tracker.disconnect", undefined);
    expect(p.signOut).not.toHaveBeenCalled();
  });

  it("a problem: the notice, Set up again, no writes and no view-only notice", async () => {
    const p = mount(broken());
    expect(text()).toContain(
      "Can't use “Jobs 2026.xlsx”: it can't be changed.",
    );
    expect(text()).not.toContain("is view-only");
    expect(button("Reconnect")).toBeNull();
    expect(button("Add label")).toBeNull();
    expect(screen.queryByRole("radio", { name: /Keep history/ })).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Set up again" }));
    expect(p.onSwitch).toHaveBeenCalled();
  });

  it("without access: Allow, then a read", async () => {
    const p = mount(broken("FileAccess", { schema: null, loadedAt: null }));
    await fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(p.files.request).toHaveBeenCalledWith("f1");
    await until(() =>
      expect(p.rpc).toHaveBeenCalledWith("tracker.refresh", undefined),
    );
  });
});
