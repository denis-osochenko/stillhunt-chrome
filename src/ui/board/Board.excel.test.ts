// @vitest-environment happy-dom
import { fireEvent, screen, waitFor } from "@testing-library/svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { controllerRows, controllerSnap } from "@@/test/helpers/board";
import { fakeExcelFiles } from "@@/test/helpers/services";
import { renderSection } from "@@/test/helpers/services";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import Board from "./Board.svelte";

const NAME = "Jobs.xlsx";
function excel(over: Partial<TrackerSnapshot> = {}): TrackerSnapshot {
  return controllerSnap(controllerRows(), {
    backend: "excel",
    source: { name: NAME, id: "h1" },
    ...over,
  });
}

function render(s: TrackerSnapshot, reconnected = s) {
  const rpc = vi.fn(async (name: string) =>
    name === "tracker.reconnect" ? reconnected : s,
  );
  const files = fakeExcelFiles();
  renderSection(
    Board as never,
    {},
    {
      rpc: rpc as never,
      files,
      snapshots: { read: async () => s, subscribe: () => () => {} } as never,
    },
  );
  return { rpc, files };
}

beforeEach(() => {
  fakeBrowser.reset();
  location.hash = "";
});

describe("Board for an Excel file", () => {
  it("shows the file name as plain text with the full name as tooltip", async () => {
    render(excel());
    const name = await screen.findByText(NAME);
    expect(name.getAttribute("title")).toBe(NAME);
    expect(screen.queryByRole("link", { name: /Jobs/ })).toBeNull();
  });

  it("asks for the file when Chrome withdrew access, and reads it again on Allow", async () => {
    const withdrawn = excel({
      readOnly: true,
      stale: true,
      error: { code: "FileAccess", message: "x" },
    });
    const t = render(withdrawn, excel());
    const allow = await screen.findByRole("button", { name: "Allow" });
    expect(
      screen.getByText(/Allow access to “Jobs\.xlsx” to see the latest copy/),
    ).toBeTruthy();
    await fireEvent.click(allow);
    await waitFor(() => expect(t.files.allowAccess).toHaveBeenCalledWith("h1"));
    expect(t.rpc).toHaveBeenCalledWith("tracker.reconnect", undefined);
  });

  it("says what cannot be used and offers Set up again", async () => {
    render(
      excel({
        readOnly: true,
        error: {
          code: "FileMissing",
          message: "it was moved, renamed or deleted",
        },
      }),
    );
    expect(
      await screen.findByText(
        /Can't use “Jobs\.xlsx”: it was moved, renamed or deleted\./,
      ),
    ).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Set up again" }));
    expect(location.hash).toBe("#setup");
  });

  it("uses the file wording for the refresh tip", async () => {
    render(excel());
    expect(await screen.findByRole("button", { name: "Refresh" })).toBeTruthy();
    expect(screen.queryByText("Reload from sheet")).toBeNull();
  });
});
