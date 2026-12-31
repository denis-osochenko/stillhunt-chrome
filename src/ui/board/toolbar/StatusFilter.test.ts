// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, within } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  boardRows,
  column,
  mount,
  NOW,
  row,
  snap,
} from "@@/test/helpers/board";
import { reduceMotion } from "@@/test/helpers/motion";
import { rowKey } from "@/tracker/keys";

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
describe("status filter", () => {
  const open = async () => {
    await screen.findByText("4 jobs · 14:05");
    await fireEvent.click(screen.getByRole("button", { name: /Any status/ }));
    return screen.getByRole("dialog", { name: "Status filter" });
  };
  const tick = (dlg: HTMLElement, name: string) =>
    fireEvent.click(within(dlg).getByRole("checkbox", { name }));

  it("shows only the picked statuses, Clear resets, the button names the choice", async () => {
    mount(snap(boardRows()));
    const dlg = await open();
    await tick(dlg, "Saved");
    await screen.findByText("1 of 4 jobs · 14:05");
    expect(screen.getByRole("button", { name: /^Saved/ })).toBeTruthy();
    await tick(dlg, "Applied");
    await screen.findByText("3 of 4 jobs · 14:05");
    expect(screen.getByRole("button", { name: /2 statuses/ })).toBeTruthy();
    expect(within(column("Saved")).getByText("Acme")).toBeTruthy();
    expect(within(column("Applied")).getByText("Globex")).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await screen.findByText("4 jobs · 14:05");
    expect(screen.getByRole("button", { name: /Any status/ })).toBeTruthy();
  });

  it("exposes each category group as a named group", async () => {
    mount(snap(boardRows()));
    const dlg = await open();
    const g = within(dlg).getByRole("group", { name: "Saved" });
    expect(within(g).getByRole("checkbox", { name: "Saved" })).toBeTruthy();
  });

  it("closes on Esc with focus back on the button, and on an outside click", async () => {
    mount(snap(boardRows()));
    await open();
    const btn = screen.getByRole("button", { name: /Any status/ });
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    await fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Status filter" })).toBeNull();
    expect(document.activeElement).toBe(btn);
    await fireEvent.click(btn);
    await fireEvent.click(document.body);
    expect(screen.queryByRole("dialog", { name: "Status filter" })).toBeNull();
  });

  it("offers No status only when a row has none, and Other for unknown labels", async () => {
    mount(snap(boardRows(), { unknownLabels: ["Ghosted"] }));
    let dlg = await open();
    expect(
      within(dlg).queryByRole("checkbox", { name: "No status" }),
    ).toBeNull();
    expect(within(dlg).getByRole("checkbox", { name: "Ghosted" })).toBeTruthy();
    cleanup();
    mount(snap([...boardRows(), row("Blank", [], 6)]));
    dlg = await (async () => {
      await screen.findByText("5 jobs · 14:05");
      await fireEvent.click(screen.getByRole("button", { name: /Any status/ }));
      return screen.getByRole("dialog", { name: "Status filter" });
    })();
    await tick(dlg, "No status");
    await screen.findByText("1 of 5 jobs · 14:05");
  });

  it("matches case-insensitively and a vanished selection filters everything out but stays on the button", async () => {
    await fakeBrowser.storage.local.set({
      "sh:board": {
        date: { kind: "any" },
        statuses: ["applied"],
        lastExpanded: false,
      },
    });
    mount(snap(boardRows()));
    await screen.findByText("2 of 4 jobs · 14:05");
    cleanup();
    await fakeBrowser.storage.local.set({
      "sh:board": {
        date: { kind: "any" },
        statuses: ["Gone"],
        lastExpanded: false,
      },
    });
    mount(snap(boardRows()));
    await screen.findByText("0 of 4 jobs · 14:05");
    expect(screen.getByRole("button", { name: /^Gone/ })).toBeTruthy();
  });

  it("lists a vanished selection so it can be unticked", async () => {
    await fakeBrowser.storage.local.set({
      "sh:board": { date: { kind: "any" }, statuses: ["Gone"] },
    });
    mount(snap(boardRows()));
    await screen.findByText("0 of 4 jobs · 14:05");
    await fireEvent.click(screen.getByRole("button", { name: /^Gone/ }));
    const dlg = screen.getByRole("dialog", { name: "Status filter" });
    await fireEvent.click(within(dlg).getByRole("checkbox", { name: "Gone" }));
    await screen.findByText("4 jobs · 14:05");
    expect(screen.getByRole("button", { name: /Any status/ })).toBeTruthy();
  });

  it("renders a category named Other next to the built-in Other group", async () => {
    const s = snap(boardRows(), { unknownLabels: ["Ghosted"] });
    const sc = s.schema;
    if (sc === null) throw new Error("no schema");
    sc.categories = [
      ...sc.categories,
      { name: "Other", color: null, meaning: "" },
    ];
    sc.labels = [...sc.labels, { label: "Odd", category: "Other" }];
    sc.settings = { ...sc.settings, boardColumns: "Saved, Applied, Other" };
    mount(s);
    await screen.findByText("4 jobs · 14:05");
    await fireEvent.click(screen.getByRole("button", { name: /Any status/ }));
    const dlg = screen.getByRole("dialog", { name: "Status filter" });
    expect(within(dlg).getByRole("checkbox", { name: "Odd" })).toBeTruthy();
    expect(within(dlg).getByRole("checkbox", { name: "Ghosted" })).toBeTruthy();
    expect(within(dlg).getAllByText("Other")).toHaveLength(2);
  });

  it("lists a waiting new status under its category, once", async () => {
    mount(
      snap(boardRows(), {
        unknownLabels: ["Countersigned"],
        pending: [
          {
            id: "p1",
            type: "setStatus",
            key: rowKey("Acme", ""),
            label: "Countersigned",
            newUnder: "Offer",
            attempts: 0,
          },
        ],
      }),
    );
    const dlg = await open();
    const offer = within(dlg).getByRole("group", { name: "Offer" });
    expect(
      within(offer).getByRole("checkbox", { name: "Countersigned" }),
    ).toBeTruthy();
    expect(within(dlg).queryByRole("group", { name: "Other" })).toBeNull();
  });
});
