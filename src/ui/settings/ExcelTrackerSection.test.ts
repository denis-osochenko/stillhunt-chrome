// @vitest-environment happy-dom
import { screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { SET_UP_HASH } from "@/platform/app-page";
import { fakeTrackerFiles, renderSection } from "@@/test/helpers/services";
import { clickButton, settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import { EVERY_VISIT_HINT } from "@/ui/files/file-state";
import ExcelTrackerSection from "./ExcelTrackerSection.svelte";
import BoardSection from "./sections/BoardSection.svelte";
import JobSitesSection from "./sections/JobSitesSection.svelte";
import LabelsSection from "./sections/LabelsSection.svelte";
import PreferencesSection from "./sections/PreferencesSection.svelte";

const excel = (over = {}) =>
  settingsSnap({
    backend: "excel",
    source: { name: "Job tracker 2026-12.xlsx", id: "f1" },
    ...over,
  });

function section(snapshot = excel(), allow = vi.fn(async () => true)) {
  const props = {
    snapshot,
    rpc: vi.fn(async () => snapshot),
    onSwitch: vi.fn(),
  };
  renderSection(ExcelTrackerSection, props, {
    files: { ...fakeTrackerFiles(), allow },
  });
  return { ...props, allow };
}

describe("ExcelTrackerSection", () => {
  it("names the file as plain text with its type, where it is and the notes", async () => {
    const p = section();
    const name = screen.getByText("Job tracker 2026-12.xlsx");
    expect(name.getAttribute("title")).toBe("Job tracker 2026-12.xlsx");
    expect(screen.getByText("· Excel file")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    expect(
      screen.getByText("The Excel file your jobs are kept in."),
    ).toBeTruthy();
    expect(
      screen.getByText("On your computer, in the folder where you saved it."),
    ).toBeTruthy();
    expect(screen.getByText(/Backup and sync are up to you\./)).toBeTruthy();
    expect(document.body.textContent).toContain(PRODUCT_NAME);
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
    await clickButton(/Switch tracker/);
    expect(p.onSwitch).toHaveBeenCalledTimes(1);
  });

  it("Refresh reads the file again", async () => {
    const p = section();
    await clickButton("Refresh");
    expect(p.rpc).toHaveBeenCalledWith("tracker.refresh", undefined);
  });

  it("without access: Allow asks Chrome during the click, then reads", async () => {
    let answer: (ok: boolean) => void = () => {};
    const allow = vi.fn(
      () => new Promise<boolean>((resolve) => (answer = resolve)),
    );
    const p = section(
      excel({
        readOnly: true,
        error: { code: "FileAccess", message: "x" },
      }),
      allow,
    );
    expect(
      screen.getByText(/Allow access to “Job tracker 2026-12\.xlsx”/),
    ).toBeTruthy();
    await clickButton("Allow");
    expect(allow).toHaveBeenCalledWith("f1");
    expect(document.body.textContent).toContain(EVERY_VISIT_HINT);
    answer(true);
    await until(() =>
      expect(p.rpc).toHaveBeenCalledWith("tracker.refresh", undefined),
    );
  });

  it("a refused Allow reads nothing", async () => {
    const p = section(
      excel({ readOnly: true, error: { code: "FileAccess", message: "x" } }),
      vi.fn(async () => false),
    );
    await clickButton("Allow");
    expect(p.rpc).not.toHaveBeenCalled();
  });

  it("with a file problem: the reason, the time of the copy and Set up again", () => {
    section(
      excel({
        readOnly: true,
        loadedAt: new Date(2026, 11, 23, 14, 2).getTime(),
        error: {
          code: "FileProblem",
          message: "Can't use “a.xlsx”: another program is using it.",
        },
      }),
    );
    expect(screen.getAllByRole("alert")[0]?.textContent).toContain(
      "another program is using it. Showing the copy from 14:02.",
    );
    expect(
      screen.getByRole("link", { name: "Set up again" }).getAttribute("href"),
    ).toBe(SET_UP_HASH);
  });
});

describe("the other Settings sections with an Excel tracker", () => {
  it.each([
    [
      PreferencesSection,
      "Saved in the Settings tab of your file, so every browser uses them.",
    ],
    [BoardSection, "when a job needs a nudge. Saved in your file."],
    [
      JobSitesSection,
      "Saved in your file; Chrome asks for access in each browser.",
    ],
    [LabelsSection, "from the Categories tab in your file"],
  ])("speak of a file, not a sheet (%#)", (component, text) => {
    renderSection(component as never, { snapshot: excel() });
    expect(document.body.textContent).toContain(text);
    expect(document.body.textContent).not.toMatch(/\bsheet\b/i);
  });
});
