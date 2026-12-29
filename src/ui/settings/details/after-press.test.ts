import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAfterPress } from "./after-press";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const setup = () => {
  const target = new EventTarget();
  const press = createAfterPress(target as never);
  const fire = (type: string, more: object = { button: 0 }) =>
    target.dispatchEvent(Object.assign(new Event(type), more));
  return { press, fire, fn: vi.fn() };
};

describe("createAfterPress", () => {
  it("runs at once when no button is down", () => {
    const { press, fn } = setup();
    press.run(fn);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it.each(["pointerup", "pointercancel", "dragend"])(
    "waits for %s, and lets the click go first",
    (end) => {
      const { press, fire, fn } = setup();
      fire("pointerdown");
      press.run(fn);
      fire(end);
      expect(fn).not.toHaveBeenCalled();
      vi.runAllTimers();
      expect(fn).toHaveBeenCalledTimes(1);
      press.run(fn);
      expect(fn).toHaveBeenCalledTimes(2);
    },
  );

  it("does not wait for the right button: its menu swallows the release", () => {
    const { press, fire, fn } = setup();
    fire("pointerdown", { button: 2 });
    press.run(fn);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a key", "keydown", {}],
    ["a move without a button", "pointermove", { buttons: 0 }],
    ["the window losing the focus", "blur", {}],
  ])("a release that never came is noticed by %s", (_, type, more) => {
    const { press, fire, fn } = setup();
    fire("pointerdown");
    press.run(fn);
    fire("pointermove", { buttons: 1 });
    expect(fn).not.toHaveBeenCalled();
    fire(type, more);
    expect(fn).toHaveBeenCalledTimes(1);
    press.run(fn);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("stops listening when destroyed", () => {
    const { press, fire, fn } = setup();
    press.destroy();
    fire("pointerdown");
    press.run(fn);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
