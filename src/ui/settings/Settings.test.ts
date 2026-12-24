// @vitest-environment happy-dom
import { cleanup, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { settingsSnap } from "@@/test/helpers/settings";
import { renderSection } from "@@/test/helpers/services";
import Settings from "./Settings.svelte";

afterEach(cleanup);

const excel = (over: Partial<TrackerSnapshot> = {}): TrackerSnapshot =>
  settingsSnap({
    backend: "excel-file",
    source: { name: "Job tracker.xlsx", id: "file-id" },
    ...over,
  });

const mount = (snapshot: TrackerSnapshot): void => {
  renderSection(Settings, {
    snapshot,
    layoutChanged: [],
    onSwitch: () => {},
    onDisconnected: () => {},
  });
};

describe("Settings write controls", () => {
  it("shows the add controls on a healthy tracker", () => {
    mount(excel());
    expect(screen.getByRole("button", { name: "Add label" })).toBeTruthy();
  });

  it("hides them when the file has a problem, whatever the flag says", () => {
    // PRD §7.2: the sections edit the tracker, so a broken file reads as
    // read-only even when the stored snapshot still says it is writable.
    mount(
      excel({
        error: {
          code: "ReadOnly",
          message: "m",
          reason: "another program is using it",
        },
        stale: true,
      }),
    );
    expect(screen.queryByRole("button", { name: "Add label" })).toBeNull();
  });
});
