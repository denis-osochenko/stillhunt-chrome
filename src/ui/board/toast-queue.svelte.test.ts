import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createToasts } from "./toast-queue.svelte";

const made: Array<{ destroy(): void }> = [];
const make = (ms?: number) => {
  const t = createToasts(ms);
  made.push(t);
  return t;
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  for (const t of made.splice(0)) t.destroy();
  vi.useRealTimers();
});

describe("toasts", () => {
  it("shows one message at a time for 8 s each", () => {
    const t = make();
    t.push("a");
    t.push("b");
    expect(t.list.map((x) => x.text)).toEqual(["a", "b"]);
    expect(t.head?.text).toBe("a");
    vi.advanceTimersByTime(7999);
    expect(t.head?.text).toBe("a");
    vi.advanceTimersByTime(1);
    expect(t.head?.text).toBe("b");
    vi.advanceTimersByTime(8000);
    expect(t.head).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("takes the duration as an argument", () => {
    const t = make(100);
    t.push("a");
    vi.advanceTimersByTime(100);
    expect(t.head).toBeNull();
  });

  it("a new move message replaces the previous one in place and reports it", () => {
    const t = make();
    const first = t.push("Moved A", true);
    t.push("plain");
    expect(first.replaced).toBeNull();
    const second = t.push("Moved B", true);
    expect(second.replaced).toBe(first.id);
    expect(t.list.map((x) => x.text)).toEqual(["Moved B", "plain"]);
    expect(t.list[0]).toMatchObject({ id: second.id, undo: true });
  });

  it("replacing the visible message restarts its 8 s", () => {
    const t = make();
    t.push("Moved A", true);
    vi.advanceTimersByTime(5000);
    t.push("Moved B", true);
    vi.advanceTimersByTime(5000);
    expect(t.head?.text).toBe("Moved B");
    vi.advanceTimersByTime(3000);
    expect(t.head).toBeNull();
  });

  it("a plain message never replaces another", () => {
    const t = make();
    expect(t.push("a").replaced).toBeNull();
    expect(t.push("b").replaced).toBeNull();
    expect(t.list).toHaveLength(2);
  });

  it("dismissing the head arms the next; a waiting one just goes", () => {
    const t = make();
    const a = t.push("a");
    const b = t.push("b");
    const c = t.push("c");
    t.dismiss(b.id);
    expect(t.list.map((x) => x.text)).toEqual(["a", "c"]);
    vi.advanceTimersByTime(6000);
    t.dismiss(a.id);
    expect(t.head?.id).toBe(c.id);
    vi.advanceTimersByTime(7999);
    expect(t.head?.id).toBe(c.id);
    vi.advanceTimersByTime(1);
    expect(t.head).toBeNull();
  });

  it("destroy leaves no timer", () => {
    const t = make();
    t.push("a");
    t.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });
});
