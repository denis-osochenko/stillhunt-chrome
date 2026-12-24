// @vitest-environment happy-dom
/** Two cards with the same company and title over a real file: what is done to a card is done to its row (Excel PRD §8.2). */
import { cleanup, fireEvent, screen, within } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { panelField } from "@@/test/helpers/board";
import { excelService } from "@@/test/helpers/excel-service";
import { HEADER, trackerDisk } from "@@/test/helpers/excel-tracker";
import { reduceMotion } from "@@/test/helpers/motion";
import { must } from "@@/test/helpers/must";
import { renderSection } from "@@/test/helpers/services";
import { until } from "@@/test/helpers/until";
import { stored } from "@@/test/helpers/tracker-service";
import { readXlsx } from "@@/test/helpers/xlsx";
import Board from "./Board.svelte";

const row = (note: string) => [
  "Acme",
  "Engineer",
  "Applied",
  46340,
  46345,
  note,
];

/** The board with the worker's service behind it, as the background answers. */
async function open(notes: string[]) {
  const disk = await trackerDisk({ rows: [HEADER, ...notes.map(row)] });
  const { service } = excelService({ f1: disk });
  await service.open({ type: "excel", fileId: "f1", name: disk.name });
  const rpc = async (method: string, params: never): Promise<unknown> => {
    switch (method) {
      case "tracker.load":
        return service.load({ maxAgeMs: 30_000 });
      case "tracker.refresh":
        return service.load();
      case "tracker.updateCells":
        return service.write({
          type: "updateCells",
          ...(params as object),
        } as never);
      case "tracker.setStatus":
        return service.write({
          type: "setStatus",
          ...(params as object),
        } as never);
      case "tracker.undoStatus":
        return service.write({
          type: "undoStatus",
          ...(params as object),
        } as never);
      default:
        return undefined;
    }
  };
  renderSection(Board as never, {}, {
    rpc,
    snapshots: {
      read: stored,
      subscribe: (fn: (s: TrackerSnapshot) => void) => {
        const heard = (c: Record<string, { newValue?: unknown }>): void => {
          const s = c["sh:snapshot"]?.newValue;
          if (s) fn(s as TrackerSnapshot);
        };
        fakeBrowser.storage.local.onChanged.addListener(heard as never);
        return () =>
          fakeBrowser.storage.local.onChanged.removeListener(heard as never);
      },
    },
  } as never);
  await screen.findAllByText("Acme");
  const rows = async (): Promise<string[]> =>
    (await readXlsx(disk.bytes)).tables.main
      .slice(1)
      .map((r) => [r[1], r[2], r[5]].join(" "))
      .sort();
  return { rows };
}
const cards = (): HTMLElement[] =>
  screen.getAllByText("Acme").map((e) => e.closest("article") as HTMLElement);
/** Opens the n-th card and returns the note its panel shows. */
async function openCard(n: number): Promise<string> {
  await fireEvent.click(must(must(cards()[n]).querySelector("button")));
  await screen.findByRole("dialog", { name: "Job details" });
  return panelField("Notes").value;
}
async function type(field: string, value: string): Promise<void> {
  await fireEvent.input(panelField(field), { target: { value } });
  await fireEvent.blur(panelField(field));
}

beforeEach(() => {
  fakeBrowser.reset();
  reduceMotion();
});
afterEach(cleanup);

describe("two cards with the same company and title", () => {
  it("each opens its own row; an edit and a rename go to it and keep the panel open", async () => {
    const { rows } = await open(["first", "second"]);
    const shown = [await openCard(0), await openCard(1)];
    expect(shown.sort()).toEqual(["first", "second"]);
    const mine = panelField("Notes").value;
    const other = mine === "first" ? "second" : "first";

    await type("Notes", "changed");
    await until(async () =>
      expect(await rows()).toEqual(
        ["Engineer Applied changed", `Engineer Applied ${other}`].sort(),
      ),
    );
    await until(() => expect(panelField("Notes").value).toBe("changed"));

    await type("Title", "Engineer II");
    await until(async () =>
      expect(await rows()).toEqual(
        ["Engineer II Applied changed", `Engineer Applied ${other}`].sort(),
      ),
    );
    await until(() => expect(screen.queryByText("Duplicate row")).toBeNull());
    expect(panelField("Notes").value).toBe("changed");
  });

  it("the panel stays with the edited one of two equal rows", async () => {
    const { rows } = await open(["same", "same"]);
    await openCard(0);
    await type("Notes", "changed");
    await until(async () =>
      expect(await rows()).toEqual([
        "Engineer Applied changed",
        "Engineer Applied same",
      ]),
    );
    await until(() => expect(panelField("Notes").value).toBe("changed"));
  });

  it("a move takes the card it was chosen on, and Undo brings that one back", async () => {
    const { rows } = await open(["first", "second"]);
    const moved = await openCard(1);
    const other = moved === "first" ? "second" : "first";
    const card = must(cards()[1]);
    await fireEvent.click(
      within(card).getByRole("button", { name: "Card menu" }),
    );
    await fireEvent.click(
      within(card).getByRole("menuitem", { name: /^All statuses/ }),
    );
    await fireEvent.click(
      await screen.findByRole("menuitem", { name: "Offer" }),
    );
    await until(async () =>
      expect(await rows()).toEqual(
        [`Engineer Offer ${moved}`, `Engineer Applied ${other}`].sort(),
      ),
    );
    await fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await until(async () =>
      expect(await rows()).toEqual(
        [`Engineer Applied ${moved}`, `Engineer Applied ${other}`].sort(),
      ),
    );
  });
});
