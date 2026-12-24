// @vitest-environment happy-dom
/** The board over an Excel tracker: no way to open the file, "file" in every text, read-only on a problem (Excel PRD §7, §8). */
import { cleanup, fireEvent, screen, within } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import {
  ACME,
  boardRows,
  card,
  mount,
  mountPanel,
  NOW,
  openAcme,
  panelField,
  row,
  tabSnap,
} from "@@/test/helpers/board";
import { reduceMotion } from "@@/test/helpers/motion";
import { until } from "@@/test/helpers/until";

const LONG = `${"Job tracker ".repeat(8)}2026-12.xlsx`;
const file = (
  rows = boardRows(),
  over: Partial<TrackerSnapshot> = {},
): TrackerSnapshot =>
  tabSnap(rows, {
    backend: "excel",
    source: { id: "f1", name: "Jobs.xlsx" },
    ...over,
  });
const broken = (code: "FileAccess" | "FileProblem") =>
  file([row("Acme", ["Saved"], 2, { link: "https://acme.test/job" })], {
    stale: true,
    error: { code, message: "it can't be changed" },
  });
const menuItems = async (name: string) => {
  await fireEvent.click(
    within(card(name)).getByRole("button", { name: "Card menu" }),
  );
  return within(within(card(name)).getByRole("menu"))
    .getAllByRole("menuitem")
    .map((el) => el.textContent.replace(/\s+/g, " ").trim());
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  location.hash = "";
  reduceMotion();
  await fakeBrowser.storage.local.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the board of an Excel tracker", () => {
  it("shows the full file name as text, with the whole name as its tooltip", async () => {
    mount(file(boardRows(), { source: { id: "f1", name: LONG } }));
    const name = await screen.findByText(LONG);
    expect(name.closest("a")).toBeNull();
    expect(name.closest("[title]")?.getAttribute("title")).toBe(LONG);
    expect(document.body.textContent).not.toContain("↗");
    expect(
      screen.getByRole("button", { name: "Refresh" }).getAttribute("data-tip"),
    ).toBe("Reload from file");
  });

  it("the card menu has no row to open", async () => {
    mount(file([row("Acme", ["Saved"], 2, { link: "https://acme.test/job" })]));
    await screen.findByText("Acme");
    const items = await menuItems("Acme");
    expect(items).toEqual(
      expect.arrayContaining(["Open details", "Open link ↗"]),
    );
    expect(items.join()).not.toContain("Open row");
  });

  it("duplicates can be edited here or in the file", async () => {
    const twin = () => row("Acme", ["Saved"], 2, { duplicate: true } as never);
    mount(file([twin(), { ...twin(), ref: { ...twin().ref, rowNumber: 3 } }]));
    expect(
      (
        await screen.findAllByTitle(
          "Two rows share this company and title. Edit one of them here or in the file.",
        )
      ).length,
    ).toBeGreaterThan(0);
  });

  it.each(["FileAccess", "FileProblem"] as const)(
    "is read-only from the last good copy on %s",
    async (code) => {
      mount(broken(code));
      await screen.findByText("Acme");
      expect(screen.queryByRole("button", { name: "Add job" })).toBeNull();
      expect(card("Acme").getAttribute("draggable")).not.toBe("true");
      expect(await menuItems("Acme")).toEqual(["Open details", "Open link ↗"]);
      await fireEvent.keyDown(document.activeElement ?? document.body, {
        key: "Escape",
      });
      await openAcme();
      expect(screen.queryByLabelText("Notes")).toBeNull();
    },
  );

  it("a move that meets a conflict names the file", async () => {
    const s = file();
    const rpc = mount(s);
    await screen.findByText("Globex");
    rpc.mockResolvedValue({
      status: "failed",
      error: { code: "Conflict", message: "x" },
    } as never);
    await fireEvent.click(
      within(card("Globex")).getByRole("button", { name: "Card menu" }),
    );
    await fireEvent.click(
      within(card("Globex")).getAllByRole("menuitem")[0] as HTMLElement,
    );
    await screen.findByText(
      "Globex changed in the file. Showing its current status.",
    );
  });

  it("Add job points at the card of a job that is there already", async () => {
    mount(file([row("Acme", ["Saved"], 2)]));
    await fireEvent.click(
      await screen.findByRole("button", { name: "Add job" }),
    );
    const dialog = await screen.findByRole("dialog");
    await fireEvent.input(await within(dialog).findByLabelText("Company"), {
      target: { value: "Acme" },
    });
    await until(() =>
      expect(dialog.textContent.replace(/\s+/g, " ")).toContain(
        "Change the company or title to add a different role. To update this one, close this and open its card.",
      ),
    );
    expect(
      within(dialog).queryByRole("button", { name: "Open sheet" }),
    ).toBeNull();
  });
});

describe("the card panel of an Excel tracker", () => {
  it("has no row link or number, and explains formula and typed cells", async () => {
    mountPanel(
      file([
        {
          ...ACME(),
          notes: "2",
          formulas: ["Notes"],
          typed: ["Source"],
        } as never,
      ]),
    );
    const panel = await openAcme();
    expect(panel.textContent).not.toMatch(/Open row|Row 2/);
    expect(
      within(panel).getByText(
        "Formula in the file. Updates when the file is opened in Excel or Google Sheets.",
      ),
    ).toBeDefined();
    expect(within(panel).getByText("Number or date in the file")).toBeDefined();
  });

  it("a conflicting edit says the file changed", async () => {
    mountPanel(file([ACME()]), {
      "tracker.updateCells": () => ({
        status: "failed",
        error: { code: "Conflict", message: "x" },
      }),
    });
    await openAcme();
    await fireEvent.input(panelField("Notes"), { target: { value: "new" } });
    await fireEvent.blur(panelField("Notes"));
    await screen.findByText("Changed in the file.");
  });
});
