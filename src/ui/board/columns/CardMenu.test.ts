// @vitest-environment happy-dom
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
  card,
  columnRows,
  dt,
  mount,
  mountPanel,
  NOW,
  tabSnap,
} from "@@/test/helpers/board";
import { reduceMotion } from "@@/test/helpers/motion";
import { must } from "@@/test/helpers/must";
import { rowKey } from "@/tracker/keys";
import { SEED_LABELS } from "@/tracker/labels";
import { layerAbove } from "../panel/focus-trap";

const other = (menu: HTMLElement) =>
  within(menu).getByRole("menuitem", { name: "Other status…" });
const details = (menu: HTMLElement) =>
  within(menu).getByRole("menuitem", { name: "Open details" });
const queryFlyout = (menu: HTMLElement) =>
  within(menu).queryByRole("dialog", { name: "Other status" });
const flyout = (menu: HTMLElement) =>
  within(menu).findByRole("dialog", { name: "Other status" });
const box = (menu: HTMLElement) =>
  within(menu).getByRole<HTMLInputElement>("combobox");

async function openMenu(name: string) {
  await screen.findByText(name);
  const more = within(card(name)).getByRole("button", { name: "Card menu" });
  await fireEvent.click(more);
  return { more, menu: within(card(name)).getByRole("menu") };
}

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

describe("card menu", () => {
  it("lists the most used labels with counts, without the card's own", async () => {
    mount(tabSnap(columnRows()));
    const { menu } = await openMenu("Globex");
    const items = within(menu)
      .getAllByRole("menuitem")
      .map((el) => el.textContent?.replace(/\s+/g, " ").trim());
    expect(items.slice(0, 3)).toEqual(["Rejected 2", "Saved 1", "Offer 1"]);
    expect(items).not.toContain("Applied 3");
    expect(within(menu).getByText("Move to · most used")).toBeTruthy();
  });

  it("moves to a most used label", async () => {
    const rpc = mount(tabSnap(columnRows()));
    const { menu } = await openMenu("Globex");
    await fireEvent.click(within(menu).getByText("Rejected"));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith(
        "tracker.setStatus",
        expect.objectContaining({ label: "Rejected" }),
      ),
    );
  });

  it("Other status… lists every status by category and marks the current one", async () => {
    mount(tabSnap(columnRows()));
    const { menu } = await openMenu("Globex");
    await fireEvent.click(other(menu));
    const sub = await flyout(menu);
    const applied = within(sub).getByRole("group", { name: "Applied" });
    expect(
      within(applied)
        .getAllByRole("option")
        .map((el) => el.textContent?.replace(/\s+/g, " ").trim()),
    ).toEqual(["Applied ✓", "Contacted by Recruiter"]);
    expect(within(sub).getByRole("group", { name: "Closed" })).toBeTruthy();
    expect(within(sub).getAllByRole("option")).toHaveLength(SEED_LABELS.length);
    const current = sub.querySelectorAll('[aria-current="true"]');
    expect([...current].map((el) => el.textContent?.trim())).toHaveLength(1);
    expect(within(sub).queryByRole("option", { name: "No status" })).toBeNull();
  });

  it("opens the link only for http(s) and the row in the sheet via rowUrl", async () => {
    mount(tabSnap(columnRows()));
    const a = await openMenu("Acme");
    expect(
      within(a.menu).getByRole("menuitem", { name: "Open link ↗" }),
    ).toHaveProperty("href", "https://acme.test/job");
    expect(
      within(a.menu)
        .getByRole("menuitem", { name: "Open row in sheet ↗" })
        .getAttribute("href"),
    ).toBe("https://docs.google.com/spreadsheets/d/s1/edit#gid=7&range=2:2");
    await fireEvent.keyDown(a.menu, { key: "Escape" });
    const g = await openMenu("Globex");
    expect(
      within(g.menu).queryByRole("menuitem", { name: /Open link/ }),
    ).toBeNull();
  });

  it("Open details selects the card", async () => {
    mount(tabSnap(columnRows()));
    const { menu } = await openMenu("Acme");
    await fireEvent.click(
      within(menu).getByRole("menuitem", { name: "Open details" }),
    );
    expect(card("Acme").classList.contains("sel")).toBe(true);
    expect(within(card("Acme")).queryByRole("menu")).toBeNull();
  });

  it("view-only: only the Open items", async () => {
    mount(tabSnap(columnRows(), { readOnly: true }));
    const { menu } = await openMenu("Acme");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((el) => el.textContent?.trim()),
    ).toEqual(["Open details", "Open link ↗", "Open row in sheet ↗"]);
  });

  it("arrow keys move inside the menu, wrapping; right/left open and close the submenu", async () => {
    mount(tabSnap(columnRows()));
    const { menu } = await openMenu("Globex");
    const list = within(menu).getAllByRole("menuitem");
    await waitFor(() => expect(document.activeElement).toBe(list[0]));
    await fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(list[1]);
    await fireEvent.keyDown(menu, { key: "ArrowUp" });
    await fireEvent.keyDown(menu, { key: "ArrowUp" });
    expect(document.activeElement).toBe(list[list.length - 1]);
    other(menu).focus();
    await fireEvent.keyDown(menu, { key: "ArrowRight" });
    await flyout(menu);
    await waitFor(() => expect(document.activeElement).toBe(box(menu)));
    // ArrowLeft belongs to the text in the box.
    await fireEvent.keyDown(box(menu), { key: "ArrowLeft" });
    expect(queryFlyout(menu)).not.toBeNull();
    expect(document.activeElement).toBe(box(menu));
    // Back on an item of the menu (hover-opened), ArrowLeft closes the fly-out.
    await fireEvent.keyDown(box(menu), { key: "Escape" });
    await fireEvent.pointerEnter(other(menu));
    await flyout(menu);
    await fireEvent.keyDown(menu, { key: "ArrowLeft" });
    expect(queryFlyout(menu)).toBeNull();
    expect(document.activeElement).toBe(other(menu));
  });

  it("Esc closes the menu and returns focus to the ⋮ button", async () => {
    mount(tabSnap(columnRows()));
    const { more, menu } = await openMenu("Globex");
    await fireEvent.keyDown(menu, { key: "Escape" });
    expect(within(card("Globex")).queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(more);
  });

  it("a click outside closes the menu", async () => {
    mount(tabSnap(columnRows()));
    await openMenu("Globex");
    await fireEvent.pointerDown(card("Acme"));
    expect(within(card("Globex")).queryByRole("menu")).toBeNull();
  });
});

describe("card menu layer and fly-out", () => {
  const rects = (a: Partial<DOMRect>, size = { width: 240, height: 200 }) =>
    vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains("more")) {
          return {
            left: 500,
            right: 528,
            top: 100,
            bottom: 128,
            ...a,
          } as DOMRect;
        }
        const left = Number.parseFloat(this.style.left || "0");
        const top = Number.parseFloat(this.style.top || "0");
        return {
          left,
          top,
          right: left + size.width,
          bottom: top + size.height,
          ...size,
        } as DOMRect;
      });

  const size = { w: window.innerWidth, h: window.innerHeight };
  afterEach(() => {
    vi.restoreAllMocks();
    window.innerWidth = size.w;
    window.innerHeight = size.h;
  });

  it("is position fixed, placed from the ⋮ button, and the card stops clipping", async () => {
    rects({});
    mount(tabSnap(columnRows()));
    const { menu } = await openMenu("Globex");
    expect(card("Globex").classList.contains("open")).toBe(true);
    expect(menu.style.left).toBe("500px");
    expect(menu.style.top).toBe("136px");
    expect(menu.style.position).toBe("fixed");
    await fireEvent.keyDown(menu, { key: "Escape" });
    expect(card("Globex").classList.contains("open")).toBe(false);
  });

  it("stays inside the viewport: clamps to the right and flips above at the bottom", async () => {
    window.innerWidth = 600;
    window.innerHeight = 260;
    rects({});
    mount(tabSnap(columnRows()));
    const { menu } = await openMenu("Globex");
    expect(menu.style.left).toBe("352px"); // 600 - 240 - 8
    expect(menu.style.top).toBe("52px"); // above does not fit: clamped to 260-200-8
  });

  it("closes when the board scrolls, the window resizes or the user clicks outside, without taking focus", async () => {
    mount(tabSnap(columnRows()));
    for (const act of [
      () => window.dispatchEvent(new Event("scroll")),
      () => window.dispatchEvent(new Event("resize")),
      () => fireEvent.pointerDown(document.body),
    ]) {
      const { more } = await openMenu("Globex");
      await act();
      await waitFor(() =>
        expect(within(card("Globex")).queryByRole("menu")).toBeNull(),
      );
      expect(document.activeElement).not.toBe(more);
    }
  });

  it("Other status… is a fly-out next to the main menu, no Back row", async () => {
    mount(tabSnap(columnRows()));
    const { menu } = await openMenu("Globex");
    const item = other(menu);
    expect(item.getAttribute("aria-haspopup")).toBe("dialog");
    expect(item.getAttribute("aria-expanded")).toBe("false");
    await fireEvent.click(item);
    const sub = await flyout(menu);
    expect(item.getAttribute("aria-expanded")).toBe("true");
    expect(
      within(menu).getAllByRole("menuitem", { name: /Open details/ }),
    ).toHaveLength(1);
    expect(within(sub).queryByText(/Back/)).toBeNull();
    expect(sub.style.position).toBe("fixed");
  });

  it("hover opens the fly-out; it flips left without room on the right", async () => {
    window.innerWidth = 700;
    window.innerHeight = 900;
    rects({});
    mount(tabSnap(columnRows()));
    const { menu } = await openMenu("Globex");
    await fireEvent.pointerEnter(other(menu));
    const sub = await flyout(menu);
    // menu left 452 (700-240-8), right 692: no room right of it
    await waitFor(() =>
      expect(Number.parseFloat(sub.style.left)).toBe(452 - 4 - 240),
    );
  });

  it("stays inside the window at the bottom, also when the list grows", async () => {
    window.innerWidth = 900;
    window.innerHeight = 500;
    const size = { width: 240, height: 200 };
    rects({ top: 400, bottom: 428 }, size);
    let resized = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: () => void) {
          resized = cb;
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    mount(tabSnap(columnRows()));
    const { menu } = await openMenu("Globex");
    await fireEvent.click(other(menu));
    const sub = await flyout(menu);
    await waitFor(() => expect(sub.style.top).toBe("192px")); // the menu's own top
    size.height = 420;
    resized();
    await waitFor(() => expect(sub.style.top).toBe("72px")); // 500 - 420 - 8
  });

  it("hovering another item closes a fly-out whose box never had the cursor", async () => {
    mount(tabSnap(columnRows()));
    const { menu } = await openMenu("Globex");
    await fireEvent.pointerEnter(other(menu));
    await flyout(menu);
    expect(document.activeElement).not.toBe(box(menu));
    await fireEvent.pointerEnter(details(menu));
    // Not at once: the pointer may only be on its way.
    expect(queryFlyout(menu)).not.toBeNull();
    await waitFor(() => expect(queryFlyout(menu)).toBeNull());
  });

  it("stays when the pointer crosses other items on its way to the box", async () => {
    mount(tabSnap(columnRows()));
    const { menu } = await openMenu("Globex");
    await fireEvent.pointerEnter(other(menu));
    const sub = await flyout(menu);
    await fireEvent.pointerEnter(
      within(menu).getByRole("menuitem", { name: /Rejected/ }),
    );
    await fireEvent.pointerEnter(sub);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(queryFlyout(menu)).toBe(sub);
  });

  it("Esc closes the fly-out first, then the menu", async () => {
    mount(tabSnap(columnRows()));
    const { more, menu } = await openMenu("Globex");
    await fireEvent.click(other(menu));
    await flyout(menu);
    await waitFor(() => expect(document.activeElement).toBe(box(menu)));
    await fireEvent.keyDown(box(menu), { key: "Escape" });
    expect(queryFlyout(menu)).toBeNull();
    expect(within(card("Globex")).queryByRole("menu")).not.toBeNull();
    expect(document.activeElement).toBe(other(menu));
    await fireEvent.keyDown(other(menu), { key: "Escape" });
    expect(within(card("Globex")).queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(more);
  });

  it("Esc on the menu closes a hover-opened fly-out first", async () => {
    mount(tabSnap(columnRows()));
    const { menu } = await openMenu("Globex");
    await fireEvent.pointerEnter(other(menu));
    await flyout(menu);
    await fireEvent.keyDown(menu, { key: "Escape" });
    expect(queryFlyout(menu)).toBeNull();
    expect(within(card("Globex")).queryByRole("menu")).not.toBeNull();
    expect(document.activeElement).toBe(other(menu));
  });
});

describe("card menu: the box in the fly-out", () => {
  async function open(
    name = "Globex",
    handlers: Parameters<typeof mountPanel>[1] = {},
  ) {
    const t = mountPanel(tabSnap(columnRows()), handlers);
    const opened = await openMenu(name);
    await fireEvent.click(other(opened.menu));
    await flyout(opened.menu);
    await waitFor(() => expect(document.activeElement).toBe(box(opened.menu)));
    return { t, ...opened };
  }
  const type = (menu: HTMLElement, value: string) =>
    fireEvent.input(box(menu), { target: { value } });

  it("the box has the field's name, as in the panel", async () => {
    const { menu } = await open();
    expect(within(menu).getByRole("combobox", { name: "Status" })).toBe(
      box(menu),
    );
  });

  it("a new status picked in the menu is a move with its category; the menu closes", async () => {
    // Still being saved: the card stands where the board puts it at once.
    const { t, more, menu } = await open("Globex", {
      "tracker.setStatus": () => new Promise(() => {}),
    });
    await type(menu, "Phone screen");
    // The DOM's own call: the focus is read before the move redraws the card in its new column.
    box(menu).dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", cancelable: true }),
    );
    expect(document.activeElement).toBe(more);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(t.calls("tracker.setStatus")).toHaveLength(1));
    // The move redraws the card in another column, and the focus follows it there.
    expect(more.isConnected).toBe(false);
    expect(document.activeElement).toBe(
      within(card("Globex")).getByRole("button", { name: "Card menu" }),
    );
    expect(t.calls("tracker.setStatus")[0]).toMatchObject({
      label: "Phone screen",
      newUnder: "In progress",
    });
  });

  it("the list goes when the tracker becomes view-only", async () => {
    const { t, menu } = await open();
    const viewOnly = { ...tabSnap(columnRows()), readOnly: true };
    t.set(viewOnly);
    await fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(queryFlyout(menu)).toBeNull());
  });

  it("an existing status picked by click is a move without a category", async () => {
    const { t, menu } = await open();
    await fireEvent.click(
      within(menu).getByRole("option", { name: "Withdrawn" }),
    );
    expect(within(card("Globex")).queryByRole("menu")).toBeNull();
    await waitFor(() => expect(t.calls("tracker.setStatus")).toHaveLength(1));
    expect(t.calls("tracker.setStatus")[0]).toMatchObject({
      label: "Withdrawn",
    });
    expect(t.calls("tracker.setStatus")[0]).not.toHaveProperty("newUnder");
  });

  it("keys from the box do not act on the menu", async () => {
    const { menu } = await open();
    for (const init of [
      { key: "ArrowDown" },
      { key: "ArrowUp" },
      { key: "Home" },
      { key: "End" },
      { key: "ArrowRight" },
      { key: "ArrowLeft" },
      { key: "Home", ctrlKey: true },
      { key: "End", metaKey: true },
      { key: "ArrowLeft", ctrlKey: true },
    ]) {
      await fireEvent.keyDown(box(menu), init);
      expect(document.activeElement).toBe(box(menu));
      expect(queryFlyout(menu)).not.toBeNull();
    }
  });

  it("Tab from the box closes the menu, as from any item", async () => {
    const { more, menu } = await open();
    const passed = await fireEvent.keyDown(box(menu), { key: "Tab" });
    expect(passed).toBe(true);
    expect(within(card("Globex")).queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(more);
  });

  it("stays open while the box has the cursor and the pointer passes over items", async () => {
    mount(tabSnap(columnRows()));
    const { menu } = await openMenu("Globex");
    await fireEvent.pointerEnter(other(menu));
    await flyout(menu);
    box(menu).focus(); // the click into the box
    await fireEvent.pointerEnter(details(menu));
    await fireEvent.pointerEnter(
      within(menu).getByRole("menuitem", { name: /Rejected/ }),
    );
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(queryFlyout(menu)).not.toBeNull();
    expect(document.activeElement).toBe(box(menu));
  });

  it("a click on another item closes the fly-out and still works", async () => {
    const { menu } = await open();
    const item = details(menu);
    item.focus(); // what the press does before the click
    await waitFor(() => expect(queryFlyout(menu)).toBeNull());
    expect(item.isConnected).toBe(true);
    await fireEvent.click(item);
    expect(card("Globex").classList.contains("sel")).toBe(true);
  });

  it("a click on the fly-out's own item keeps it and returns the cursor", async () => {
    const { menu } = await open();
    await type(menu, "Pho");
    other(menu).focus();
    await fireEvent.click(other(menu));
    await waitFor(() => expect(document.activeElement).toBe(box(menu)));
    expect(box(menu).value).toBe("Pho");
  });

  it("a press on the menu's heading takes the cursor, and the list still works", async () => {
    const { t, menu } = await open();
    menu.focus(); // what the browser does for a press beside the items
    expect(queryFlyout(menu)).not.toBeNull();
    await fireEvent.click(
      within(menu).getByRole("option", { name: "Withdrawn" }),
    );
    await waitFor(() => expect(t.calls("tracker.setStatus")).toHaveLength(1));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("a press beside the box does not take the cursor from it", async () => {
    const { menu } = await open();
    const sub = must(queryFlyout(menu) ?? undefined);
    expect(await fireEvent.mouseDown(sub)).toBe(false);
    expect(await fireEvent.mouseDown(box(menu))).toBe(true);
  });

  it("a drag that starts in the fly-out does not drag the card", async () => {
    const { menu } = await open();
    const data = dt();
    expect(await fireEvent.dragStart(box(menu), { dataTransfer: data })).toBe(
      false,
    );
    expect(data.setData).not.toHaveBeenCalled();
    expect(queryFlyout(menu)).not.toBeNull();
  });

  it("is still a layer above the panel", async () => {
    await open();
    expect(layerAbove()).toBe(true);
  });
});

describe("card menu: the statuses a waiting change adds", () => {
  it("offers them and the unlisted ones in the fly-out", async () => {
    mount(
      tabSnap(columnRows(), {
        unknownLabels: ["Ghosted"],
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
    const { menu } = await openMenu("Globex");
    await fireEvent.click(other(menu));
    const sub = await flyout(menu);
    const group = (name: string) => within(sub).getByRole("group", { name });
    expect(
      within(group("Offer")).getByRole("option", { name: "Countersigned" }),
    ).toBeTruthy();
    expect(
      within(group("In progress")).getByRole("option", { name: "Ghosted" }),
    ).toBeTruthy();
  });
});

describe("card menu: waiting changes and the card", () => {
  it("Open link follows a waiting Link edit", async () => {
    mount(
      tabSnap(columnRows(), {
        pending: [
          {
            id: "p1",
            type: "updateCells",
            key: rowKey("Globex", ""),
            changes: { Link: "https://new.test/x" },
            attempts: 0,
          },
        ],
      }),
    );
    const { menu } = await openMenu("Globex");
    expect(
      within(menu).getByRole("menuitem", { name: "Open link ↗" }),
    ).toHaveProperty("href", "https://new.test/x");
  });

  it("an unmounted source card ends the drag (listeners removed, ctl.drag cleared)", async () => {
    const ctl = { drag: null as { key: string } | null, snapshot: null };
    const key = rowKey("Globex", "");
    const c = {
      key,
      ref: { key, rowNumber: 3 },
      company: "Globex",
      title: "",
      label: "Applied",
      tone: null,
      showPill: false,
      ageDays: null,
      stale: false,
      hasNotes: false,
      link: "",
      pending: null,
    };
    const { render } = await import("@testing-library/svelte");
    const CardView = (await import("./Card.svelte")).default;
    render(
      CardView as never,
      {
        card: c,
        ctl: {
          ...ctl,
          get drag() {
            return ctl.drag;
          },
          set drag(d) {
            ctl.drag = d;
          },
          snapshot: { readOnly: false },
        },
      } as never,
    );
    const remove = vi.spyOn(document, "removeEventListener");
    await fireEvent.dragStart(screen.getByRole("article"), {
      dataTransfer: dt(),
    });
    await waitFor(() => expect(ctl.drag).toEqual({ key }));
    cleanup();
    expect(ctl.drag).toBeNull();
    expect(remove).toHaveBeenCalledWith("keydown", expect.anything(), true);
    expect(remove).toHaveBeenCalledWith("dragend", expect.anything(), true);
  });
});
