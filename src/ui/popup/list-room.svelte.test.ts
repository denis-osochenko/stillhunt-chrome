// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createListRoom } from "./list-room.svelte";

let room: ReturnType<typeof createListRoom>;
let stop: () => void;
const pointer = (type: string, buttons = 0) =>
  document.body.dispatchEvent(
    Object.assign(new Event(type, { bubbles: true }), { buttons }),
  );

beforeEach(() => {
  vi.useFakeTimers();
  room = createListRoom();
  stop = room.watch(window);
});
afterEach(() => {
  stop();
  vi.useRealTimers();
});

describe("room for the status list", () => {
  it("is taken while the list is open, and given back when it closes", () => {
    expect(room.tall).toBe(false);
    room.listOpen(true);
    expect(room.tall).toBe(true);
    room.listOpen(false);
    expect(room.tall).toBe(false);
  });

  // Shrinking under a pressed pointer would move the button away and lose the click.
  it.each(["pointerup", "pointercancel"])(
    "is given back only after the press that closed the list ends with %s, and its click",
    (end) => {
      room.listOpen(true);
      pointer("pointerdown");
      room.listOpen(false);
      vi.runAllTimers();
      expect(room.tall).toBe(true);
      pointer(end);
      expect(room.tall).toBe(true); // mouseup and click follow in the same task
      vi.runAllTimers();
      expect(room.tall).toBe(false);
    },
  );

  // A right press opens the system's menu, and on a Mac its end is never told.
  it("is given back when the pointer moves without a button, if the press never ends", () => {
    room.listOpen(true);
    pointer("pointerdown", 2);
    room.listOpen(false);
    pointer("pointermove", 1);
    vi.runAllTimers();
    expect(room.tall).toBe(true); // still pressed: a hand that moves a little in a click
    pointer("pointermove", 0);
    vi.runAllTimers();
    expect(room.tall).toBe(false);
  });

  it("is given back at once when a press has ended before the list closes", () => {
    room.listOpen(true);
    pointer("pointerdown");
    pointer("pointerup");
    room.listOpen(false);
    expect(room.tall).toBe(false);
  });

  it("stays when the list opens again during the press", () => {
    room.listOpen(true);
    pointer("pointerdown");
    room.listOpen(false);
    room.listOpen(true);
    pointer("pointerup");
    vi.runAllTimers();
    expect(room.tall).toBe(true);
  });

  it("is not changed by presses while the list stays open or closed", () => {
    pointer("pointerdown");
    pointer("pointerup");
    vi.runAllTimers();
    expect(room.tall).toBe(false);
    room.listOpen(true);
    pointer("pointerdown");
    pointer("pointerup");
    vi.runAllTimers();
    expect(room.tall).toBe(true);
  });

  it("sees a press whose events an element keeps to itself", () => {
    const stopper = (e: Event) => e.stopPropagation();
    document.body.addEventListener("pointerdown", stopper);
    room.listOpen(true);
    pointer("pointerdown");
    room.listOpen(false);
    expect(room.tall).toBe(true);
    document.body.removeEventListener("pointerdown", stopper);
  });
});
