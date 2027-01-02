// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  card,
  column,
  columnRows,
  done,
  dt,
  NOW,
  panelDialog,
  row,
  tabSnap,
  overRail,
} from "@@/test/helpers/board";
import { must } from "@@/test/helpers/must";
import { reduceMotion } from "@@/test/helpers/motion";
import { renderSection } from "@@/test/helpers/services";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { REFUSAL } from "@/ui/statuses/options";
import Board from "../Board.svelte";

const HELP = "Enter to save, Esc to cancel";

/** The snapshot after a move, as the worker reads it back. */
function moved(
  s: TrackerSnapshot,
  p: { ref: { key: string }; label: string; newUnder?: string },
): TrackerSnapshot {
  const schema = must(s.schema);
  const added = p.newUnder && { label: p.label, category: p.newUnder };
  return {
    ...s,
    schema: added ? { ...schema, labels: [...schema.labels, added] } : schema,
    rows: s.rows.map((r) =>
      r.ref.key === p.ref.key ? { ...r, status: [p.label] } : r,
    ),
  };
}

/** The board over `s`; `push` sends a new snapshot, as the worker does. */
function open(
  s: TrackerSnapshot = tabSnap(columnRows()),
  refusal?: { status: "failed"; error: unknown },
) {
  let current = s;
  let push: (next: TrackerSnapshot) => void = () => {};
  const rpc = vi.fn(async (method: string, params: unknown) => {
    if (method === "tracker.load" || method === "tracker.refresh")
      return current;
    if (method === "tracker.setStatus" && refusal) return refusal;
    if (method === "tracker.setStatus")
      current = moved(current, params as Parameters<typeof moved>[1]);
    return done();
  });
  renderSection(
    Board as never,
    {},
    {
      rpc: rpc as never,
      snapshots: {
        read: async () => current,
        subscribe: (cb: (next: TrackerSnapshot) => void) => {
          push = cb;
          return () => {};
        },
      } as never,
    },
  );
  return {
    sent: () =>
      (rpc.mock.calls as unknown as [string, Record<string, unknown>][])
        .filter((c) => c[0] === "tracker.setStatus")
        .map((c) => c[1]),
    push: (next: TrackerSnapshot) => push((current = next)),
  };
}

async function drop(company: string, col: string) {
  await screen.findByText(company);
  await fireEvent.dragStart(card(company), { dataTransfer: dt() });
  await waitFor(() => expect(document.querySelector(".zone")).not.toBeNull());
  if (screen.queryByRole("region", { name: col }) === null) await overRail();
  await fireEvent.drop(
    within(column(col)).getByRole("button", { name: "+ New status" }),
    { dataTransfer: dt() },
  );
}

const box = () => screen.queryByRole("textbox", { name: /^New status under/ });
const theBox = () => must(box()) as HTMLInputElement;
const type = (value: string) =>
  fireEvent.input(theBox(), { target: { value } });
async function press(key: string, init: KeyboardEventInit = {}) {
  const e = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  await fireEvent(theBox(), e);
  return e;
}
/** The line under the box. */
const line = () =>
  must(theBox().closest("article")?.querySelector('[role="status"]'));
const lineText = () => line().textContent?.trim();
const mainButton = (company: string) =>
  must(card(company).querySelector<HTMLButtonElement>("button.body"));
const companies = (col: string) =>
  [...column(col).querySelectorAll(".co")].map((c) => c.textContent);
/** A click elsewhere: the focus moves to another control. */
const elsewhere = () => {
  const b = screen.getByRole("button", { name: "Add job" });
  b.focus();
  return b;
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

describe("the card being named", () => {
  it("stands at the top of the column with a focused box and the help line", async () => {
    const t = open();
    await drop("Acme", "Applied");
    expect(companies("Applied")[0]).toBe("Acme");
    expect(companies("Saved")).toEqual([]);
    const input = theBox();
    expect(input.getAttribute("aria-label")).toBe("New status under Applied");
    expect(input.maxLength).toBe(100);
    expect(document.activeElement).toBe(input);
    expect(lineText()).toBe(HELP);
    expect(input.getAttribute("aria-describedby")).toBe(line().id);
    expect(t.sent()).toEqual([]);
  });

  it("takes the column's tone", async () => {
    open();
    await drop("Acme", "In progress");
    expect(theBox().parentElement?.getAttribute("style")).toContain(
      "--tone-bg-light",
    );
  });

  it("cannot be dragged and has no menu", async () => {
    open();
    await drop("Acme", "In progress");
    const article = must(theBox().closest("article"));
    expect(article.getAttribute("draggable")).toBeNull();
    expect(within(article).queryByRole("button")).toBeNull();
  });

  it("keeps the focus on a press on the card around the box", async () => {
    open();
    await drop("Acme", "In progress");
    const company = within(must(theBox().closest("article"))).getByText("Acme");
    expect(await fireEvent.mouseDown(company)).toBe(false);
    expect(await fireEvent.mouseDown(theBox())).toBe(true);
  });

  it("Enter moves the job to the new status and focuses the card", async () => {
    const t = open();
    await drop("Acme", "In progress");
    const input = theBox();
    await type("Phone screen");
    await press("Enter");
    await waitFor(() => expect(box()).toBeNull());
    expect(t.sent()).toEqual([
      expect.objectContaining({
        label: "Phone screen",
        newUnder: "In progress",
        expected: ["Saved"],
      }),
    ]);
    await waitFor(() =>
      expect(document.activeElement).toBe(mainButton("Acme")),
    );
    // The redraw blurs the removed box: neither a second move nor a focus change.
    await fireEvent.blur(input);
    expect(t.sent()).toHaveLength(1);
    expect(document.activeElement).toBe(mainButton("Acme"));
  });

  it("a refused move takes the focus back with the card", async () => {
    open(undefined, {
      status: "failed",
      error: { code: "NotFound", message: "The row is gone." },
    });
    await screen.findByText("Acme");
    const from = must(card("Acme").closest("section")).getAttribute(
      "aria-label",
    );
    await drop("Acme", "In progress");
    await type("Phone screen");
    await press("Enter");
    await waitFor(() => expect(companies(must(from))).toContain("Acme"));
    await waitFor(() =>
      expect(document.activeElement).toBe(mainButton("Acme")),
    );
  });

  it("an Enter that is still held does not press the card", async () => {
    open();
    await drop("Acme", "In progress");
    await type("Phone screen");
    await press("Enter");
    await waitFor(() =>
      expect(document.activeElement).toBe(mainButton("Acme")),
    );
    const key = (repeat: boolean) =>
      fireEvent.keyDown(mainButton("Acme"), { key: "Enter", repeat });
    expect(await key(true)).toBe(false);
    expect(await key(true)).toBe(false);
    await fireEvent.keyUp(mainButton("Acme"), { key: "Enter" });
    expect(await key(false)).toBe(true);
    expect(await key(true)).toBe(true);
  });

  it("a click elsewhere does the same and leaves the focus there", async () => {
    const t = open();
    await drop("Acme", "In progress");
    await type("Phone screen");
    const other = elsewhere();
    await waitFor(() => expect(box()).toBeNull());
    expect(t.sent()).toEqual([
      expect.objectContaining({
        label: "Phone screen",
        newUnder: "In progress",
      }),
    ]);
    expect(document.activeElement).toBe(other);
  });

  it("a blur while the box keeps the focus, as for another window, does nothing", async () => {
    const t = open();
    await drop("Acme", "In progress");
    await type("Phone screen");
    await fireEvent.blur(theBox());
    expect(theBox().value).toBe("Phone screen");
    expect(t.sent()).toEqual([]);
  });

  it("is not saved when the board goes away with the box, as on the browser's Back", async () => {
    const t = open();
    await drop("Acme", "In progress");
    await type("Phone scr");
    // Chrome blurs a focused element while it is being removed.
    theBox().blur();
    cleanup();
    await tick();
    expect(t.sent()).toEqual([]);
  });

  it("Esc puts the card back and focuses it", async () => {
    const t = open();
    await drop("Acme", "In progress");
    await type("Phone screen");
    const e = await press("Escape");
    expect(e.defaultPrevented).toBe(true);
    await waitFor(() => expect(box()).toBeNull());
    expect(companies("Saved")).toEqual(["Acme"]);
    await waitFor(() =>
      expect(document.activeElement).toBe(mainButton("Acme")),
    );
    expect(t.sent()).toEqual([]);
  });

  /** An open panel, a search text and a listener on the window around the box. */
  async function surrounded() {
    await screen.findByText("Acme");
    await fireEvent.click(mainButton("Globex"));
    await screen.findByRole("dialog", { name: "Job details" });
    await drop("Acme", "In progress");
    const search = screen.getByRole<HTMLInputElement>("searchbox");
    await fireEvent.input(search, { target: { value: "c" } });
    const heard = vi.fn();
    window.addEventListener("keydown", heard);
    return {
      search,
      heard,
      stop: () => window.removeEventListener("keydown", heard),
    };
  }

  it("the panel stays aside while a card is named, and comes back after", async () => {
    open();
    const around = await surrounded();
    around.stop();
    const panel = must(panelDialog());
    expect(panel.classList.contains("away")).toBe(true);
    await press("Escape");
    await waitFor(() => expect(panel.classList.contains("away")).toBe(false));
  });

  /** Acme is being named "Phone screen", and the button goes down on Globex. */
  async function pressElsewhere(buttons = 1) {
    const t = open();
    await drop("Acme", "In progress");
    await type("Phone screen");
    await fireEvent.mouseDown(mainButton("Globex"), { buttons });
    mainButton("Globex").focus(); // what the press does
    await settled();
    return t;
  }
  const settled = () => new Promise((r) => setTimeout(r, 20));

  // The board redrawn under a pressed button puts another card under the pointer: its click or drag would hit that one.
  it("lasts until the press that leaves the box has ended, and its click", async () => {
    const t = await pressElsewhere();
    expect(box()).not.toBeNull();
    expect(t.sent()).toEqual([]);
    await fireEvent.mouseUp(mainButton("Globex"));
    expect(box()).not.toBeNull(); // the click follows in the same task
    await fireEvent.click(mainButton("Globex"));
    await waitFor(() => expect(box()).toBeNull());
    expect(t.sent()).toMatchObject([
      { label: "Phone screen", newUnder: "In progress" },
    ]);
    await waitFor(() => expect(document.activeElement).toBe(panelDialog()));
  });

  it("lasts until the click on the board's background, although that press closes the panel", async () => {
    open();
    await screen.findByText("Acme");
    await fireEvent.click(mainButton("Globex"));
    await screen.findByRole("dialog", { name: "Job details" });
    await drop("Acme", "In progress");
    const ground = column("Offer");
    await fireEvent.pointerDown(ground);
    await settled();
    expect(box()).not.toBeNull();
    await fireEvent.mouseDown(ground, { buttons: 1 });
    theBox().blur(); // what the press does
    await settled();
    expect(box()).not.toBeNull();
    await fireEvent.mouseUp(ground);
    await fireEvent.click(ground);
    await waitFor(() => expect(box()).toBeNull());
    expect(panelDialog()).toBeNull();
  });

  it("lasts until the drag that leaves the box is over", async () => {
    const t = await pressElsewhere();
    await fireEvent.dragStart(card("Globex"), { dataTransfer: dt() });
    await waitFor(() => expect(document.querySelector(".zone")).not.toBeNull());
    expect(t.sent()).toEqual([]);
    await fireEvent.dragEnd(card("Globex"));
    await waitFor(() => expect(t.sent()).toHaveLength(1));
    expect(box()).toBeNull();
  });

  it("another card dropped on New status is named next, and the first name is saved", async () => {
    const t = await pressElsewhere();
    await drop("Globex", "Offer");
    await waitFor(() => expect(t.sent()).toHaveLength(1));
    expect(t.sent()).toMatchObject([{ label: "Phone screen" }]);
    await settled();
    expect(theBox().getAttribute("aria-label")).toBe("New status under Offer");
    expect(theBox().value).toBe("");
  });

  // A right press opens the system's menu, and on a Mac its end is never told.
  it("ends when the mouse moves without a button, if the press never ended", async () => {
    const t = await pressElsewhere(2);
    await fireEvent.mouseMove(mainButton("Globex"), { buttons: 2 });
    await settled();
    expect(box()).not.toBeNull();
    await fireEvent.mouseMove(mainButton("Globex"), { buttons: 0 });
    await waitFor(() => expect(box()).toBeNull());
    expect(t.sent()).toHaveLength(1);
  });

  it("goes on when the box is pressed again before the button is up", async () => {
    const t = await pressElsewhere();
    theBox().focus();
    await fireEvent.mouseUp(theBox());
    await settled();
    expect(box()).not.toBeNull();
    expect(t.sent()).toEqual([]);
  });

  it("is saved before the control that was clicked acts, as it may leave the board", async () => {
    const t = await pressElsewhere();
    const other = screen.getByRole("button", { name: "Settings" });
    const atClick = vi.fn(() => t.sent().length);
    other.addEventListener("click", atClick);
    await fireEvent.mouseUp(other);
    await fireEvent.click(other);
    expect(atClick).toHaveReturnedWith(1);
  });

  it("Esc leaves the open panel and the search text alone", async () => {
    open();
    const around = await surrounded();
    await press("Escape");
    around.stop();
    expect(around.heard).not.toHaveBeenCalled();
    expect(box()).toBeNull();
    expect(panelDialog()).not.toBeNull();
    expect(around.search.value).toBe("c");
  });

  it.each(["Enter", "Escape"])(
    "%s during a composition stays in the box, not cancelled",
    async (key) => {
      const t = open();
      const around = await surrounded();
      await type("Phone screen");
      const e = await press(key, { isComposing: true });
      around.stop();
      expect(e.defaultPrevented).toBe(false);
      expect(around.heard).not.toHaveBeenCalled();
      expect(theBox().value).toBe("Phone screen");
      expect(panelDialog()).not.toBeNull();
      expect(around.search.value).toBe("c");
      expect(t.sent()).toEqual([]);
    },
  );

  it.each([
    ["Enter", ""],
    ["leaving", "   "],
    ["leaving", "a, b"],
  ])("%s with %j puts the card back", async (how, text) => {
    const t = open();
    await drop("Acme", "In progress");
    await type(text);
    if (how === "Enter") await press("Enter");
    else elsewhere();
    await waitFor(() => expect(box()).toBeNull());
    expect(companies("Saved")).toEqual(["Acme"]);
    expect(t.sent()).toEqual([]);
  });

  it("shows why a name is not allowed, and Enter keeps the box", async () => {
    const t = open();
    await drop("Acme", "In progress");
    await type("a; b");
    expect(lineText()).toBe(REFUSAL);
    expect(theBox().getAttribute("aria-invalid")).toBe("true");
    await press("Enter");
    expect(theBox().value).toBe("a; b");
    expect(document.activeElement).toBe(theBox());
    expect(t.sent()).toEqual([]);
    await type("a b");
    expect(lineText()).toBe(HELP);
    expect(theBox().getAttribute("aria-invalid")).toBeNull();
  });

  it("says that a status exists, and Enter moves to it in its own column", async () => {
    const t = open();
    await drop("Acme", "In progress");
    await type("rejected");
    expect(lineText()).toBe(
      "You already have this one, under Closed. Enter uses it.",
    );
    await press("Enter");
    await waitFor(() => expect(t.sent()).toHaveLength(1));
    expect(t.sent()[0]).toMatchObject({ label: "Rejected" });
    expect(t.sent()[0]).not.toHaveProperty("newUnder");
    // Closed is the folded last column: its strip stands for the card.
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: /^Expand Closed/ }),
      ),
    );
  });

  it("is back where it was after the page is opened again", async () => {
    const t = open();
    await drop("Acme", "In progress");
    await type("Phone screen");
    expect(t.sent()).toEqual([]);
    cleanup();
    open();
    await screen.findByText("Acme");
    expect(box()).toBeNull();
    expect(companies("Saved")).toEqual(["Acme"]);
  });

  it("keeps the last column open while named, and folds it afterwards", async () => {
    open();
    await drop("Acme", "Closed");
    expect(companies("Closed")[0]).toBe("Acme");
    expect(document.activeElement).toBe(theBox());
    await press("Escape");
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Closed" })).toBeNull(),
    );
  });

  it("stays when a filter hides the job", async () => {
    open();
    await drop("Acme", "In progress");
    await fireEvent.input(screen.getByRole("searchbox"), {
      target: { value: "no such job" },
    });
    expect(companies("In progress")).toEqual(["Acme"]);
  });

  it("keeps the element, text, cursor and focus when a snapshot arrives", async () => {
    const t = open();
    await drop("Globex", "Applied");
    await type("Phone screen");
    const input = theBox();
    input.setSelectionRange(2, 2);
    const article = input.closest("article");
    t.push(
      tabSnap([row("Newco", ["Applied"], 1), ...columnRows()], {
        loadedAt: NOW + 1,
      }),
    );
    await screen.findByText("Newco");
    expect(theBox()).toBe(input);
    expect(input.closest("article")).toBe(article);
    expect(input.value).toBe("Phone screen");
    expect(input.selectionStart).toBe(2);
    expect(document.activeElement).toBe(input);
    expect(t.sent()).toEqual([]);
  });

  it("keeps the element when the job gains a second row", async () => {
    const t = open();
    await drop("Globex", "Applied");
    await type("Phone screen");
    const input = theBox();
    t.push(
      tabSnap([...columnRows(), row("Globex", ["Saved"], 10)], {
        loadedAt: NOW + 1,
      }),
    );
    await waitFor(() => expect(companies("Saved")).toContain("Globex"));
    expect(theBox()).toBe(input);
    expect(input.value).toBe("Phone screen");
    expect(document.activeElement).toBe(input);
    expect(t.sent()).toEqual([]);
  });
});
