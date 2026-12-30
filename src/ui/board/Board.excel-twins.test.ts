// @vitest-environment happy-dom
/** Excel PRD M9: two rows of one job are two cards, each with its own panel. */
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { twin, twinTracker } from "@@/test/fakes/excel/twin-tracker";
import { mountPanel, NOW, panelField, snap } from "@@/test/helpers/board";
import { reduceMotion } from "@@/test/helpers/motion";
import { ExcelBackend } from "@/backends/excel/backend";
import { TrackerFile } from "@/backends/excel/tracker-file";

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  location.hash = "";
  reduceMotion();
  await fakeBrowser.storage.local.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** The board's snapshot of a file as the backend reads it. */
async function twins() {
  const file = twinTracker([
    [twin("Applied"), "first"],
    [twin("Applied"), "second"],
  ]);
  const sleep = async () => undefined;
  const { rows, schema } = await new ExcelBackend(
    async () => new TrackerFile(file, sleep),
    { sleep },
  ).load();
  return snap(rows, { backend: "excel", schema, mainTabId: 1 });
}

it("the panel shows the notes of the card it was opened from", async () => {
  mountPanel(await twins());
  await waitFor(() => screen.getAllByText("Acme"));
  expect(screen.getAllByText("Duplicate row")).toHaveLength(2);
  await fireEvent.click(screen.getAllByText("Engineer")[1] as HTMLElement);
  await screen.findByRole("dialog", { name: "Job details" });
  expect(panelField("Notes").value).toBe("second");
});
