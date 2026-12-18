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
import { reduceMotion } from "../../../test/helpers/motion";
import { renderSection } from "../../../test/helpers/services";
import type { TrackerSnapshot } from "../../service/snapshot";
import { SEED_CATEGORIES } from "../../tracker/categories";
import { rowKey } from "../../tracker/keys";
import { SEED_LABELS } from "../../tracker/labels";
import { SEED_SETTINGS } from "../../tracker/settings";
import type { TrackerRow } from "../../tracker/types";
import Board from "./Board.svelte";
import { allowDrop, beginDrag } from "./drag";

const NOW = new Date(2026, 11, 18, 14, 5).getTime();

function row(
  company: string,
  status: string[],
  n: number,
  over: Partial<TrackerRow> = {},
): TrackerRow {
  return {
    ref: { key: rowKey(company, ""), rowNumber: n },
    company,
    title: "",
    status,
    updatedOn: "2026-12-17",
    extra: {},
    ...over,
  };
}

function snap(
  rows: TrackerRow[],
  over: Partial<TrackerSnapshot> = {},
): TrackerSnapshot {
  return {
    backend: "google-sheets",
    source: { name: "My jobs", id: "s1" },
    schema: {
      columns: {},
      extraHeaders: [],
      statusMode: "single",
      labels: [...SEED_LABELS],
      categories: [...SEED_CATEGORIES],
      settings: { ...SEED_SETTINGS },
    },
    rows,
    unknownLabels: [],
    readOnly: false,
    loadedAt: NOW,
    stale: false,
    pendingWrites: 0,
    mainTabId: 7,
    ...over,
  };
}

const base = () => [
  row("Acme", ["Saved"], 2, { link: "https://acme.test/job" }),
  row("Globex", ["Applied"], 3, { link: "ftp://globex.test" }),
  row("Initech", ["Applied"], 4),
  row("Umbrella", ["Applied"], 5),
  row("Hooli", ["Rejected"], 6),
  row("Pied Piper", ["Rejected"], 7),
  row("Stark", ["Offer"], 8),
  row("Nameless", [], 9),
];

function mount(s: TrackerSnapshot) {
  const rpc = vi.fn(async () => s);
  renderSection(
    Board as never,
    {},
    {
      rpc: rpc as never,
      snapshots: { read: async () => s, subscribe: () => () => {} } as never,
    },
  );
  return rpc;
}

const dt = () => ({
  setData: vi.fn(),
  setDragImage: vi.fn(),
  effectAllowed: "",
  dropEffect: "",
});

const zone = (col: string, label: string) =>
  within(column(col)).getByRole("button", { name: label });
const zonesIn = (col: string) =>
  [...column(col).querySelectorAll<HTMLElement>(".zone")].map((z) =>
    z.getAttribute("aria-label"),
  );
const noZones = () => expect(document.querySelector(".zone")).toBeNull();
/** happy-dom's dragover is a plain Event without coordinates; a MouseEvent carries clientX. */
const over = (el: HTMLElement, clientX: number) =>
  el.dispatchEvent(new MouseEvent("dragover", { clientX, bubbles: true }));
const column = (name: string) => screen.getByRole("region", { name });
const card = (name: string) =>
  screen.getByText(name).closest("article") as HTMLElement;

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
    mount(snap(base()));
    const { menu } = await openMenu("Globex");
    const items = within(menu)
      .getAllByRole("menuitem")
      .map((el) => el.textContent?.replace(/\s+/g, " ").trim());
    expect(items.slice(0, 3)).toEqual(["Rejected 2", "Saved 1", "Offer 1"]);
    expect(items).not.toContain("Applied 3");
    expect(within(menu).getByText("Move to · most used")).toBeTruthy();
  });

  it("is a role=menu whose first item takes focus", async () => {
    mount(snap(base()));
    const { menu } = await openMenu("Globex");
    expect(menu.getAttribute("role")).toBe("menu");
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(menu).getAllByRole("menuitem")[0],
      ),
    );
  });

  it("moves to a most used label", async () => {
    const rpc = mount(snap(base()));
    const { menu } = await openMenu("Globex");
    await fireEvent.click(within(menu).getByText("Rejected"));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith(
        "tracker.setStatus",
        expect.objectContaining({ label: "Rejected" }),
      ),
    );
  });

  it("All statuses opens every label by category and marks the current one", async () => {
    mount(snap(base()));
    const { menu } = await openMenu("Globex");
    await fireEvent.click(
      within(menu).getByRole("menuitem", { name: /All statuses/ }),
    );
    const sub = await within(menu).findByRole("menu", {
      name: "All statuses",
    });
    const applied = within(sub).getByRole("group", { name: "Applied" });
    expect(within(applied).getByText("current")).toBeTruthy();
    expect(
      within(applied)
        .getAllByRole("menuitem")
        .map((el) => el.textContent?.replace(/\s+/g, " ").trim()),
    ).toEqual(["Applied current", "Contacted by Recruiter"]);
    expect(within(sub).getByRole("group", { name: "Closed" })).toBeTruthy();
    expect(within(sub).getAllByText("current")).toHaveLength(1);
  });

  it("opens the link only for http(s) and the row in the sheet via rowUrl", async () => {
    mount(snap(base()));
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
    mount(snap(base()));
    const { menu } = await openMenu("Acme");
    await fireEvent.click(
      within(menu).getByRole("menuitem", { name: "Open details" }),
    );
    expect(card("Acme").classList.contains("sel")).toBe(true);
    expect(within(card("Acme")).queryByRole("menu")).toBeNull();
  });

  it("view-only: only the Open items", async () => {
    mount(snap(base(), { readOnly: true }));
    const { menu } = await openMenu("Acme");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((el) => el.textContent?.trim()),
    ).toEqual(["Open details", "Open link ↗", "Open row in sheet ↗"]);
  });

  it("arrow keys move inside the menu, wrapping; right/left open and close the submenu", async () => {
    mount(snap(base()));
    const { menu } = await openMenu("Globex");
    const list = within(menu).getAllByRole("menuitem");
    await waitFor(() => expect(document.activeElement).toBe(list[0]));
    await fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(list[1]);
    await fireEvent.keyDown(menu, { key: "ArrowUp" });
    await fireEvent.keyDown(menu, { key: "ArrowUp" });
    expect(document.activeElement).toBe(list[list.length - 1]);
    const all = within(menu).getByRole("menuitem", { name: /All statuses/ });
    all.focus();
    await fireEvent.keyDown(menu, { key: "ArrowRight" });
    await within(menu).findByRole("menu", { name: "All statuses" });
    await fireEvent.keyDown(menu, { key: "ArrowLeft" });
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(menu).getByRole("menuitem", { name: /All statuses/ }),
      ),
    );
    expect(
      within(menu).queryByRole("menu", { name: "All statuses" }),
    ).toBeNull();
  });

  it("Esc closes the menu and returns focus to the ⋯ button", async () => {
    mount(snap(base()));
    const { more, menu } = await openMenu("Globex");
    await fireEvent.keyDown(menu, { key: "Escape" });
    expect(within(card("Globex")).queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(more);
  });

  it("a click outside closes the menu", async () => {
    mount(snap(base()));
    await openMenu("Globex");
    await fireEvent.pointerDown(card("Acme"));
    expect(within(card("Globex")).queryByRole("menu")).toBeNull();
  });
});

describe("drag to a status", () => {
  async function start(name: string) {
    await screen.findByText(name);
    const source = card(name);
    await fireEvent.dragStart(source, { dataTransfer: dt() });
    await waitFor(() => expect(document.querySelector(".zone")).not.toBeNull());
    return source;
  }

  it("dragstart turns every target column, the collapsed one too, into zones", async () => {
    mount(snap(base()));
    await screen.findByText("Globex");
    expect(screen.queryByRole("region", { name: "Closed" })).toBeNull();
    const source = await start("Globex");
    expect(zonesIn("Saved")).toEqual(["Saved"]);
    expect(zonesIn("Applied")).toEqual(["Applied", "Contacted by Recruiter"]);
    expect(zonesIn("Closed")).toHaveLength(5);
    expect(zone("Closed", "Rejected")).toBeTruthy();
    // the source card stays mounted (hidden), so the browser keeps the drag
    expect(source.isConnected).toBe(true);
    expect(source.closest(".list")?.classList.contains("away")).toBe(true);
    // No status is not a drop target
    expect(zonesIn("No status")).toEqual([]);
    expect(column("No status").querySelector(".list.away")).toBeNull();
  });

  it("drop on a zone moves to exactly that label", async () => {
    const rpc = mount(snap(base()));
    await start("Globex");
    const z = zone("Closed", "Withdrawn");
    await fireEvent.dragOver(z, { dataTransfer: dt() });
    expect(z.classList.contains("hot")).toBe(true);
    await fireEvent.drop(z, { dataTransfer: dt() });
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith(
        "tracker.setStatus",
        expect.objectContaining({ label: "Withdrawn" }),
      ),
    );
    noZones();
  });

  it("drop on the current label changes nothing", async () => {
    const rpc = mount(snap(base()));
    await start("Globex");
    await fireEvent.drop(zone("Applied", "Applied"), { dataTransfer: dt() });
    expect(rpc).not.toHaveBeenCalledWith(
      "tracker.setStatus",
      expect.anything(),
    );
    noZones();
  });

  it("Esc ends the drag without a move", async () => {
    const rpc = mount(snap(base()));
    await start("Globex");
    await fireEvent.keyDown(document.body, { key: "Escape" });
    noZones();
    expect(rpc).not.toHaveBeenCalledWith(
      "tracker.setStatus",
      expect.anything(),
    );
  });

  it("dragend, and a drop outside any zone, end the drag", async () => {
    const rpc = mount(snap(base()));
    const source = await start("Globex");
    await fireEvent.dragEnd(source);
    noZones();
    await start("Globex");
    await fireEvent.drop(document.body, { dataTransfer: dt() });
    noZones();
    expect(rpc).not.toHaveBeenCalledWith(
      "tracker.setStatus",
      expect.anything(),
    );
  });

  it("a view-only card is not draggable", async () => {
    mount(snap(base(), { readOnly: true }));
    await screen.findByText("Globex");
    expect(card("Globex").getAttribute("draggable")).toBeNull();
  });

  it("dragover near the board's edge scrolls it sideways, only during a drag", async () => {
    mount(snap(base()));
    await screen.findByText("Globex");
    const board = screen.getByRole("main", { name: "Board" });
    board.getBoundingClientRect = () =>
      ({ left: 0, right: 1000, top: 0, bottom: 500 }) as DOMRect;
    let left = 300; // happy-dom has no layout to clamp or apply scrolling
    Object.defineProperty(board, "scrollLeft", {
      get: () => left,
      set: (v: number) => (left = v),
    });
    over(board, 995);
    expect(board.scrollLeft).toBe(300);
    await start("Globex");
    over(board, 995);
    expect(board.scrollLeft).toBeGreaterThan(300);
    const after = board.scrollLeft;
    over(board, 5);
    expect(board.scrollLeft).toBeLessThan(after);
    const mid = board.scrollLeft;
    over(board, 500);
    expect(board.scrollLeft).toBe(mid);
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

  it("is position fixed, placed from the ⋯ button, and the card stops clipping", async () => {
    rects({});
    mount(snap(base()));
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
    mount(snap(base()));
    const { menu } = await openMenu("Globex");
    expect(menu.style.left).toBe("352px"); // 600 - 240 - 8
    expect(menu.style.top).toBe("52px"); // above does not fit: clamped to 260-200-8
  });

  it("closes when the board scrolls, the window resizes or the user clicks outside, without taking focus", async () => {
    mount(snap(base()));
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

  it("All statuses is a fly-out next to the main menu, no Back row", async () => {
    mount(snap(base()));
    const { menu } = await openMenu("Globex");
    const all = within(menu).getByRole("menuitem", { name: /All statuses/ });
    expect(all.getAttribute("aria-expanded")).toBe("false");
    await fireEvent.click(all);
    const sub = await within(menu).findByRole("menu", { name: "All statuses" });
    expect(all.getAttribute("aria-expanded")).toBe("true");
    expect(
      within(menu).getAllByRole("menuitem", { name: /Open details/ }),
    ).toHaveLength(1);
    expect(within(sub).queryByText(/Back/)).toBeNull();
    expect(sub.style.position).toBe("fixed");
    await fireEvent.keyDown(menu, { key: "ArrowLeft" });
    await waitFor(() =>
      expect(
        within(menu).queryByRole("menu", { name: "All statuses" }),
      ).toBeNull(),
    );
    expect(all.getAttribute("aria-expanded")).toBe("false");
  });

  it("hover opens the fly-out; it flips left without room on the right", async () => {
    window.innerWidth = 700;
    window.innerHeight = 900;
    rects({});
    mount(snap(base()));
    const { menu } = await openMenu("Globex");
    const all = within(menu).getByRole("menuitem", { name: /All statuses/ });
    await fireEvent.pointerEnter(all);
    const sub = await within(menu).findByRole("menu", { name: "All statuses" });
    // menu left 452 (700-240-8), right 692: no room right of it
    await waitFor(() =>
      expect(Number.parseFloat(sub.style.left)).toBeLessThan(452),
    );
  });

  it("click keeps a fly-out opened by hover; hovering another item closes it", async () => {
    mount(snap(base()));
    const { menu } = await openMenu("Globex");
    const all = within(menu).getByRole("menuitem", { name: /All statuses/ });
    await fireEvent.pointerEnter(all);
    await within(menu).findByRole("menu", { name: "All statuses" });
    await fireEvent.click(all);
    expect(
      within(menu).getByRole("menu", { name: "All statuses" }),
    ).toBeTruthy();
    await fireEvent.pointerEnter(
      within(menu).getByRole("menuitem", { name: "Open details" }),
    );
    expect(
      within(menu).queryByRole("menu", { name: "All statuses" }),
    ).toBeNull();
  });

  it("Esc closes the fly-out first, then the menu", async () => {
    mount(snap(base()));
    const { menu } = await openMenu("Globex");
    const all = within(menu).getByRole("menuitem", { name: /All statuses/ });
    await fireEvent.click(all);
    await within(menu).findByRole("menu", { name: "All statuses" });
    await fireEvent.keyDown(menu, { key: "Escape" });
    expect(
      within(menu).queryByRole("menu", { name: "All statuses" }),
    ).toBeNull();
    expect(within(card("Globex")).queryByRole("menu")).not.toBeNull();
    await fireEvent.keyDown(menu, { key: "Escape" });
    expect(within(card("Globex")).queryByRole("menu")).toBeNull();
  });

  it("Open link follows a waiting Link edit", async () => {
    mount(
      snap(base(), {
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

describe("beginDrag", () => {
  const ctlOf = () => {
    const ctl = { drag: null as { key: string } | null };
    return ctl as never as Parameters<typeof beginDrag>[3] & {
      drag: { key: string } | null;
    };
  };
  const evt = () => {
    const d = dt();
    return { e: { dataTransfer: d } as unknown as DragEvent, d };
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("stores the key, sets the drag image and defers ctl.drag by a tick", () => {
    const ctl = ctlOf();
    const el = document.createElement("div");
    const { e, d } = evt();
    const cancel = beginDrag(e, el, "k1", ctl);
    expect(d.setData).toHaveBeenCalledWith("text/plain", "k1");
    expect(d.setDragImage).toHaveBeenCalledWith(
      el,
      expect.any(Number),
      expect.any(Number),
    );
    expect(ctl.drag).toBeNull();
    vi.advanceTimersByTime(1);
    expect(ctl.drag).toEqual({ key: "k1" });
    cancel();
    expect(ctl.drag).toBeNull();
  });

  it("a dragend before the tick means the drag never shows", () => {
    const ctl = ctlOf();
    const cancel = beginDrag(evt().e, document.createElement("div"), "k1", ctl);
    cancel();
    vi.advanceTimersByTime(5);
    expect(ctl.drag).toBeNull();
  });

  it("removes its document listeners when the drag ends", () => {
    const ctl = ctlOf();
    const add = vi.spyOn(document, "addEventListener");
    const remove = vi.spyOn(document, "removeEventListener");
    beginDrag(evt().e, document.createElement("div"), "k1", ctl)();
    expect(remove).toHaveBeenCalledTimes(add.mock.calls.length);
    add.mockRestore();
    remove.mockRestore();
  });

  it("allowDrop cancels dragover and shows a move cursor", () => {
    const d = dt();
    const preventDefault = vi.fn();
    allowDrop({ preventDefault, dataTransfer: d } as never);
    expect(preventDefault).toHaveBeenCalled();
    expect(d.dropEffect).toBe("move");
  });
});
