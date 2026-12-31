// @vitest-environment happy-dom
// any-status HLD §3.5: the panel's status field.
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  ACME,
  mountPanel,
  NOW,
  openAcme,
  panelDialog,
  panelField,
  panelRow,
  stubWidth,
  tabSnap,
} from "@@/test/helpers/board";
import { must } from "@@/test/helpers/must";
import { SEED_CATEGORIES } from "@/tracker/categories";
import { toneFromColour } from "@/tracker/tone";
import type { TrackerSnapshot } from "@/service/contract/snapshot";

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  location.hash = "";
  stubWidth(1280);
  await fakeBrowser.storage.local.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const field = () =>
  must(document.querySelector<HTMLElement>("#panel-status") ?? undefined);
const box = () => screen.getByRole<HTMLInputElement>("combobox");
const options = () =>
  screen
    .getAllByRole("option")
    .map((el) => el.textContent?.replace(/\s+/g, " ").trim());
const group = (name: string) =>
  within(screen.getByRole("listbox")).getByRole("group", { name });
const type = (value: string) => fireEvent.input(box(), { target: { value } });
const enter = () => fireEvent.keyDown(box(), { key: "Enter" });

async function openPanel(
  s: TrackerSnapshot = tabSnap([ACME()]),
  handlers: Parameters<typeof mountPanel>[1] = {},
) {
  const t = mountPanel(s, handlers);
  await openAcme();
  return t;
}

/** The dark background of a category's tone, as `toneStyle` writes it. */
const toneOf = (name: string) =>
  `--tone-bg-dark: ${
    must(
      toneFromColour(
        must(SEED_CATEGORIES.find((c) => c.name === name)).color,
      ) ?? undefined,
    ).dark.bg
  }`;

const waiting = (label: string, newUnder: string) =>
  tabSnap([ACME()], {
    pending: [
      {
        id: "p1",
        type: "setStatus",
        key: ACME().ref.key,
        label,
        newUnder,
        attempts: 0,
      },
    ],
  });

describe("Card panel status", () => {
  it("is a picker named Status, showing the current status", async () => {
    await openPanel();
    expect(screen.getByRole("button", { name: "Status Saved" })).toBe(field());
    expect(field().getAttribute("style")).toContain(toneOf("Saved"));
  });

  it("lists a custom status under In progress, marked as current", async () => {
    await openPanel(tabSnap([panelRow("Acme", ["PO Interview"], 2)]));
    expect(field().getAttribute("style")).toContain(toneOf("In progress"));
    await fireEvent.click(field());
    const custom = within(group("In progress")).getByRole("option", {
      name: /PO Interview/,
    });
    expect(custom.getAttribute("aria-current")).toBe("true");
  });

  it("a status picked in the list is a move, and focus returns to the field", async () => {
    const t = await openPanel();
    await fireEvent.click(field());
    await fireEvent.click(screen.getByRole("option", { name: "Applied" }));
    await waitFor(() => expect(t.calls("tracker.setStatus")).toHaveLength(1));
    expect(t.calls("tracker.setStatus")[0]).toMatchObject({ label: "Applied" });
    expect(t.calls("tracker.setStatus")[0]).not.toHaveProperty("newUnder");
    expect(t.calls("tracker.updateCells")).toHaveLength(0);
    expect(document.activeElement).toBe(field());
  });

  it("a new status is a move with its category", async () => {
    const t = await openPanel();
    await fireEvent.click(field());
    await type("Phone screen");
    await enter();
    await waitFor(() => expect(t.calls("tracker.setStatus")).toHaveLength(1));
    expect(t.calls("tracker.setStatus")[0]).toMatchObject({
      label: "Phone screen",
      newUnder: "In progress",
    });
  });

  it("does not offer No status to a job that has a status", async () => {
    await openPanel();
    await fireEvent.click(field());
    expect(options()).not.toContain("No status");
  });

  it("offers No status to a job without one, and picking it does nothing", async () => {
    const t = await openPanel(tabSnap([panelRow("Acme", [], 2)]));
    await fireEvent.click(
      screen.getByRole("button", { name: "Status No status" }),
    );
    await fireEvent.click(screen.getByRole("option", { name: /No status/ }));
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(t.calls("tracker.setStatus")).toHaveLength(0);
    expect(t.calls("tracker.addLabels")).toHaveLength(0);
  });

  it("Esc closes the list and leaves the panel open; a second Esc closes it", async () => {
    await openPanel();
    await fireEvent.click(field());
    await fireEvent.keyDown(box(), { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(panelDialog()).not.toBeNull();
    expect(document.activeElement).toBe(field());
    await fireEvent.keyDown(field(), { key: "Escape" });
    expect(panelDialog()).toBeNull();
  });

  it("Tab leaves the box for the next field, and the list closes", async () => {
    await openPanel();
    await fireEvent.click(field());
    expect(await fireEvent.keyDown(box(), { key: "Tab" })).toBe(true);
    expect(document.activeElement).toBe(box()); // the browser moves it, not the panel
    panelField("Salary").focus();
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(document.activeElement).toBe(panelField("Salary"));
  });

  it("view-only shows the status as plain text", async () => {
    await openPanel(tabSnap([ACME()], { readOnly: true }));
    expect(screen.getByText("Saved", { selector: ".plain" })).toBeTruthy();
    expect(document.querySelector("#panel-status")).toBeNull();
  });

  it("knows the status of a waiting change and the unlisted ones", async () => {
    const s = waiting("Countersigned", "Offer");
    await openPanel({ ...s, unknownLabels: ["Ghosted"] });
    expect(field().getAttribute("style")).toContain(toneOf("Offer"));
    await fireEvent.click(field());
    expect(
      within(group("Offer")).getByRole("option", { name: /Countersigned/ }),
    ).toBeTruthy();
    expect(
      within(group("In progress")).getByRole("option", { name: "Ghosted" }),
    ).toBeTruthy();
  });

  it("colours a waiting new status in the history by its category", async () => {
    const s = waiting("Countersigned", "Offer");
    await openPanel({
      ...s,
      schema: { ...must(s.schema ?? undefined), statusMode: "history" },
    });
    const items = screen.getAllByRole("listitem");
    expect(items.at(-1)?.textContent).toContain("Countersigned");
    expect(
      items.at(-1)?.querySelector(".sh-dot")?.getAttribute("style"),
    ).toContain(toneOf("Offer"));
  });
});
