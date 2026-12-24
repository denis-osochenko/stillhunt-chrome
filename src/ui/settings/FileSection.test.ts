// @vitest-environment happy-dom
import { fireEvent, screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { TrackerError } from "@/errors";
import { excelSnapshot } from "@@/test/helpers/excel-snapshot";
import { renderSection } from "@@/test/helpers/services";
import { untilTrue } from "@@/test/helpers/until";
import FileSection from "./FileSection.svelte";

const button = (name: string) =>
  screen.getByRole<HTMLButtonElement>("button", { name });

function setup(over: Record<string, unknown> = {}) {
  const onSwitch = vi.fn();
  const rpc = vi.fn(async () => excelSnapshot());
  renderSection(FileSection as never, {
    snapshot: excelSnapshot(),
    onSwitch,
    rpc,
    ...over,
  });
  return { onSwitch, rpc };
}

describe("the Tracker section of an Excel tracker", () => {
  it("shows the name and type as text, where the file is, the advice and the notes", () => {
    setup();
    const name = screen.getByText("Jobs.xlsx");
    expect(name.closest("a")).toBeNull();
    expect(name.parentElement?.textContent.trim()).toBe(
      "Jobs.xlsx · Excel file",
    );
    expect(name.parentElement?.title).toBe("Jobs.xlsx");
    for (const text of [
      "The Excel file your jobs are kept in.",
      "On your computer, in the folder where you saved it.",
      /^Backup and sync are up to you\./,
      /If it offers “Allow on every visit”, choose it\./,
      /^Don't edit this file in Excel while you use/,
      /^On another computer, wait for your cloud storage/,
    ])
      expect(screen.getByText(text)).toBeDefined();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("Refresh reads the file; a failed call says why", async () => {
    const { rpc } = setup();
    await fireEvent.click(button("Refresh"));
    expect(rpc).toHaveBeenCalledWith("tracker.refresh", undefined);
    await untilTrue(() => !button("Refresh").disabled);

    rpc.mockRejectedValueOnce(new TrackerError("Unknown", "boom"));
    await fireEvent.click(button("Refresh"));
    await untilTrue(() => screen.getByRole("alert").textContent !== "");
  });

  it("Switch tracker and, on a file problem, Set up again enter set-up; ✕ closes", async () => {
    const onClose = vi.fn();
    const { onSwitch } = setup({
      snapshot: excelSnapshot(["FileProblem", "it can't be changed"]),
      onClose,
    });
    await fireEvent.click(button("Switch tracker"));
    await fireEvent.click(button("Set up again"));
    expect(onSwitch).toHaveBeenCalledTimes(2);
    await fireEvent.click(screen.getByRole("button", { name: /close/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
