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
  column,
  columnRows,
  dt,
  mount,
  NOW,
  overRail,
  pend,
  tabSnap,
} from "@@/test/helpers/board";
import { must } from "@@/test/helpers/must";
import { reduceMotion, spyAnimate } from "@@/test/helpers/motion";
import { rowKey } from "@/tracker/keys";
import { allowDrop, beginDrag } from "./drag";

const zone = (col: string, label: string) =>
  within(column(col)).getByRole("button", { name: label });
const zonesIn = (col: string) =>
  [...column(col).querySelectorAll<HTMLElement>(".zone")].map((z) =>
    z.getAttribute("aria-label"),
  );
const NEW = "+ New status";
const noZones = () => expect(document.querySelector(".zone")).toBeNull();
/** happy-dom's dragover is a plain Event without coordinates; a MouseEvent carries clientX. */
const over = (el: HTMLElement, clientX: number) =>
  el.dispatchEvent(new MouseEvent("dragover", { clientX, bubbles: true }));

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

describe("drag to a status", () => {
  async function start(name: string) {
    await screen.findByText(name);
    const source = card(name);
    await fireEvent.dragStart(source, { dataTransfer: dt() });
    await waitFor(() => expect(document.querySelector(".zone")).not.toBeNull());
    return source;
  }

  it("dragstart turns every open target column into zones", async () => {
    mount(tabSnap(columnRows()));
    await screen.findByText("Globex");
    expect(screen.queryByRole("region", { name: "Closed" })).toBeNull();
    const source = await start("Globex");
    expect(zonesIn("Saved")).toEqual(["Saved", NEW]);
    expect(zonesIn("Applied")).toEqual([
      "Applied",
      "Contacted by Recruiter",
      NEW,
    ]);
    // the source card stays mounted (hidden), so the browser keeps the drag
    expect(source.isConnected).toBe(true);
    expect(source.closest(".list")?.classList.contains("away")).toBe(true);
    // No status is not a drop target
    expect(zonesIn("No status")).toEqual([]);
    expect(column("No status").querySelector(".list.away")).toBeNull();
  });

  it("the folded last column stays a strip, and opens its zones only under the card", async () => {
    mount(tabSnap(columnRows()));
    await start("Globex");
    const closed = () => screen.queryByRole("region", { name: "Closed" });
    const rail = must(document.querySelector(".rail"));
    const leaveTo = (relatedTarget: Element) =>
      fireEvent(
        rail,
        new MouseEvent("dragleave", { bubbles: true, relatedTarget }),
      );
    expect(closed()).toBeNull();
    expect(rail.querySelector(".strip.target")).not.toBeNull();

    await overRail();
    expect(zonesIn("Closed")).toHaveLength(6);
    expect(zonesIn("Closed").at(-1)).toBe(NEW);
    await leaveTo(zone("Closed", "Rejected"));
    expect(closed()).not.toBeNull();
    await leaveTo(column("Applied"));
    expect(closed()).toBeNull();
  });

  it("a drag that ended over the folded column leaves it closed for the next one", async () => {
    mount(tabSnap(columnRows()));
    const source = await start("Globex");
    await overRail();
    await fireEvent.dragEnd(source);
    noZones();
    await start("Globex");
    expect(screen.queryByRole("region", { name: "Closed" })).toBeNull();
  });

  it("no column moves when a drag starts or ends", async () => {
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: Element) {
        // Another width for every layout, so each measured change would be animated.
        return new DOMRect(0, 0, document.querySelectorAll(".zone").length, 9);
      },
    );
    const animate = spyAnimate();
    mount(tabSnap(columnRows()));
    const source = await start("Globex");
    await fireEvent.dragEnd(source);
    noZones();
    expect(animate).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("a column without statuses has only the new-status zone", async () => {
    const s = tabSnap(columnRows());
    const schema = must(s.schema);
    mount({
      ...s,
      schema: {
        ...schema,
        labels: schema.labels.filter((l) => l.category !== "Saved"),
      },
    });
    await start("Globex");
    expect(zonesIn("Saved")).toEqual([NEW]);
  });

  it("a status that waits to be saved has its zone, in its tone", async () => {
    mount(
      tabSnap(columnRows(), {
        pending: [
          pend({
            id: "q1",
            key: rowKey("Initech", ""),
            label: "Phone screen",
            newUnder: "In progress",
          }),
        ],
      }),
    );
    await start("Globex");
    expect(zonesIn("In progress").slice(-2)).toEqual(["Phone screen", NEW]);
    const pill = zone("In progress", "Phone screen").querySelector(".sh-pill");
    expect(pill?.getAttribute("style")).toContain("--tone-bg-light");
  });

  it("a drop on the new-status zone ends the drag and sends nothing", async () => {
    const rpc = mount(tabSnap(columnRows()));
    await start("Globex");
    const z = zone("In progress", NEW);
    await fireEvent.dragOver(z, { dataTransfer: dt() });
    expect(z.classList.contains("hot")).toBe(true);
    await fireEvent.dragLeave(z);
    expect(z.classList.contains("hot")).toBe(false);
    await fireEvent.drop(z, { dataTransfer: dt() });
    noZones();
    expect(
      screen.getByRole("textbox", { name: "New status under In progress" }),
    ).toBeTruthy();
    expect(rpc).not.toHaveBeenCalledWith(
      "tracker.setStatus",
      expect.anything(),
    );
  });

  it("drop on a zone moves to exactly that label", async () => {
    const rpc = mount(tabSnap(columnRows()));
    await start("Globex");
    await overRail();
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
    const rpc = mount(tabSnap(columnRows()));
    await start("Globex");
    await fireEvent.drop(zone("Applied", "Applied"), { dataTransfer: dt() });
    expect(rpc).not.toHaveBeenCalledWith(
      "tracker.setStatus",
      expect.anything(),
    );
    noZones();
  });

  it("Esc ends the drag without a move", async () => {
    const rpc = mount(tabSnap(columnRows()));
    await start("Globex");
    await fireEvent.keyDown(document.body, { key: "Escape" });
    noZones();
    expect(rpc).not.toHaveBeenCalledWith(
      "tracker.setStatus",
      expect.anything(),
    );
  });

  it("dragend, and a drop outside any zone, end the drag", async () => {
    const rpc = mount(tabSnap(columnRows()));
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
    mount(tabSnap(columnRows(), { readOnly: true }));
    await screen.findByText("Globex");
    expect(card("Globex").getAttribute("draggable")).toBeNull();
  });

  it("dragover near the board's edge scrolls it sideways, only during a drag", async () => {
    mount(tabSnap(columnRows()));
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
