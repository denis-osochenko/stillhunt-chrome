// @vitest-environment happy-dom
/** The Settings view per storage type (excel PRD §6, §8). */
import { cleanup, fireEvent, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fileProblem, noAccess } from "@/backends/excel/problem";
import { toErrorInfo, type TrackerError } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fakeFileServices, renderSection } from "@@/test/helpers/services";
import { clickButton, settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import Settings from "./Settings.svelte";

afterEach(cleanup);
const NAME = "Job tracker 2026-12.xlsx";

function mount(over: Partial<TrackerSnapshot>, ask = async () => true) {
  const files = fakeFileServices({ ask: vi.fn(ask) });
  const rpc = vi.fn(async () => settingsSnap());
  const onSwitch = vi.fn();
  renderSection(
    Settings,
    {
      snapshot: settingsSnap(over),
      layoutChanged: [],
      onSwitch,
      onDisconnected: vi.fn(),
      rpc,
    },
    { files },
  );
  return { files, rpc, onSwitch };
}
const excel = (e?: TrackerError, loadedAt = 1) => ({
  backend: "excel" as const,
  source: { id: "f1", name: NAME },
  loadedAt,
  ...(e ? { error: toErrorInfo(e), stale: true } : {}),
});
const headings = () =>
  screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
const button = (name: string | RegExp) =>
  screen.queryByRole("button", { name });

describe("an Excel tracker", () => {
  it("speaks of the file, says where it is, and has Disconnect instead of Account", () => {
    mount(excel());
    for (const text of [
      "The Excel file your jobs are kept in.",
      "On your computer, in the folder where you saved it.",
      "Backup and sync are up to you. Keep the file in a folder your cloud storage syncs.",
      "Saved in the Settings tab of your file, so every browser uses them.",
      "Column order and when a job needs a nudge. Saved in your file.",
      "Saved in your file; Chrome asks for access in each browser.",
    ])
      expect(screen.getByText(text), text).toBeTruthy();
    expect(screen.getByText(/Categories tab in your file/)).toBeTruthy();
    expect(
      screen.getByRole("list", { name: "Good to know" }).children,
    ).toHaveLength(3);
    expect(headings()).toContain("Disconnect");
    expect(headings()).not.toContain("Account");
    expect(screen.queryByText("Open sheet")).toBeNull();
    expect(button("Refresh")).toBeTruthy();
    expect(button("Switch tracker")).toBeTruthy();
    expect(button("Reconnect")).toBeNull();
    expect(document.body.textContent).not.toMatch(
      /\bsheet\b|spreadsheet|Google (sign|account)/i,
    );
  });

  it("without access: the notice once, no controls that write, and Allow reads again", async () => {
    const { files, rpc } = mount(excel(noAccess(NAME)));
    expect(screen.getAllByText(/^Allow access to/)).toHaveLength(1);
    expect(button("Add label")).toBeNull();
    expect(screen.queryByText(/view-only/)).toBeNull();
    await clickButton("Allow");
    await until(() =>
      expect(rpc).toHaveBeenCalledWith("tracker.refresh", undefined),
    );
    expect(files.ask).toHaveBeenCalledWith("f1");
  });

  it("a problem: the reason with the time of the copy, and Set up again", async () => {
    const at = new Date(2026, 11, 22, 14, 2).getTime();
    const { onSwitch } = mount(excel(fileProblem(NAME, "missing"), at));
    expect(
      screen.getAllByText(
        `Can't use “${NAME}”: it was moved, renamed or deleted. Showing the copy from 14:02.`,
      ),
    ).toHaveLength(1);
    expect(button("Add label")).toBeNull();
    expect(
      screen.getAllByText(
        "Your file can't be changed now: your choice applies to this browser only.",
      ).length,
    ).toBeGreaterThan(0);
    await fireEvent.click(screen.getByRole("button", { name: "Set up again" }));
    expect(onSwitch).toHaveBeenCalledTimes(1);
  });
});

it("a Google Sheets tracker keeps its texts, link and Account", () => {
  mount({});
  for (const text of [
    "The Google Sheet your jobs are kept in.",
    "Saved in the Settings tab of your sheet, so every browser uses them.",
    "Column order and when a job needs a nudge. Saved in your sheet.",
    "Saved in your sheet; Chrome asks for access in each browser.",
  ])
    expect(screen.getByText(text), text).toBeTruthy();
  expect(screen.getByRole("link", { name: "Open sheet" })).toBeTruthy();
  expect(headings()).toContain("Account");
  expect(headings()).not.toContain("Disconnect");
  expect(screen.queryByText(/On your computer|Good to know/)).toBeNull();
});
