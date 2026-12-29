// @vitest-environment happy-dom
import { cleanup, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fakeServices, renderSection } from "@@/test/helpers/services";
import { clickButton, settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import Settings from "./Settings.svelte";

afterEach(cleanup);

const NAME = "Job tracker 2026-12.xlsx";
const excel = (over: Partial<TrackerSnapshot> = {}) =>
  settingsSnap({
    backend: "excel",
    source: { name: NAME, id: "f1" },
    ...over,
  });

function mount(snapshot = excel()) {
  const { auth } = fakeServices();
  const rpc = vi.fn(async () => snapshot);
  const props = {
    snapshot,
    layoutChanged: [],
    onSwitch: vi.fn(),
    onDisconnected: vi.fn(),
  };
  renderSection(Settings as never, props, { rpc: rpc as never, auth });
  return { ...props, rpc, auth };
}

const page = () => document.body.textContent?.replace(/\s+/g, " ") ?? "";

describe("Settings of an Excel tracker", () => {
  it("names the file without a link, with its type, hint and notes", () => {
    mount();
    const name = screen.getByText(NAME);
    expect(name.getAttribute("title")).toBe(NAME);
    expect(screen.queryByRole("link", { name: NAME })).toBeNull();
    expect(screen.queryByRole("link", { name: "Open sheet" })).toBeNull();
    for (const t of [
      `${NAME} · Excel file`,
      "The Excel file your jobs are kept in.",
      "On your computer, in the folder where you saved it.",
      "Backup and sync are up to you. Keep the file in a folder your cloud storage syncs.",
      'Chrome may ask for access to this file again. If it offers "Allow on every visit", choose it.',
      `Don't edit this file in Excel while you use ${PRODUCT_NAME}. Changes made in both at the same time can be lost.`,
      "On another computer, wait for your cloud storage to finish syncing, then open the same file there.",
      "Saved in the Settings tab of your file, so every browser uses them.",
      "Column order and when a job needs a nudge. Saved in your file.",
      "Saved in your file; Chrome asks for access in each browser.",
      "from the Categories tab in your file",
    ])
      expect(page()).toContain(t);
    expect(screen.queryByRole("button", { name: "Set up again" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Set up again" })).toBeNull();
  });

  it("has no Google, sheet, account or sign-in wording", () => {
    mount();
    // The names of the sections stay; "Google Sheets" is only in the formula note, which is not here.
    expect(page()).not.toMatch(/sign(ed)? ?(in|out)|spreadsheet|your sheet/i);
    expect(
      page().match(/.{80}(Google (?!Drive)|limit).{40}/)?.[0],
    ).toBeUndefined();
  });

  it("Disconnect forgets the file without touching Google", async () => {
    const p = mount();
    expect(
      screen.getByText(
        `${PRODUCT_NAME} forgets this file. The file itself is not changed.`,
      ),
    ).toBeTruthy();
    await clickButton(/^Disconnect$/);
    await until(() => expect(p.onDisconnected).toHaveBeenCalled());
    expect(p.rpc).toHaveBeenCalledWith("tracker.disconnect", undefined);
    expect(p.auth.signOut).not.toHaveBeenCalled();
    expect(p.auth.getToken).not.toHaveBeenCalled();
  });

  it("on a file problem shows the notice, and Set up again switches", async () => {
    const p = mount(
      excel({
        readOnly: true,
        stale: true,
        loadedAt: new Date(2026, 11, 18, 14, 2).getTime(),
        error: {
          code: "FileProblem",
          message: "x",
          problem: { kind: "unwritable" },
        },
      }),
    );
    expect(screen.getByText(/Can't use/).textContent).toBe(
      `Can't use “${NAME}”: it can't be changed. Showing the copy from 14:02.`,
    );
    expect(page()).not.toMatch(/view-only|Something went wrong/);
    expect(screen.queryByRole("button", { name: "Reconnect" })).toBeNull();
    screen.getByRole("link", { name: "Set up again" }).click();
    expect(p.onSwitch).toHaveBeenCalledTimes(1);
  });

  it("without access shows Allow", () => {
    mount(
      excel({
        readOnly: true,
        error: { code: "FileAccess", message: "x" },
      }),
    );
    expect(screen.getByRole("button", { name: "Allow" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeTruthy();
  });
});

describe("Job sites of an Excel tracker that cannot be used", () => {
  it("does not speak of a view-only spreadsheet", async () => {
    const snapshot = excel({
      readOnly: true,
      error: { code: "FileAccess", message: "x" },
    });
    mount(snapshot);
    await until(() =>
      expect(page()).toContain(
        "The file can't be changed now: your choice applies to this browser only.",
      ),
    );
    expect(page()).not.toContain("View-only");
  });
});
