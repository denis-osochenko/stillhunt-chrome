import { afterEach, expect, it, vi } from "vitest";
import { parseHTML } from "@@/test/helpers/dom";
import { must } from "@@/test/helpers/must";
import { isOwnMutation, debounce } from "./observe";

it("isOwnMutation covers the added date choices", () => {
  const document = parseHTML(
    '<ul id="l"><li class="sh-date-option"><b>x</b></li></ul>',
  );
  const list = must(document.getElementById("l"));
  const row = must(document.querySelector(".sh-date-option"));
  expect(isOwnMutation({ target: list, addedNodes: [row] })).toBe(true);
  expect(isOwnMutation({ target: must(row.querySelector("b")) })).toBe(true);
});

it("isOwnMutation recognises extension nodes only", () => {
  const document = parseHTML(
    '<div id="c"><div class="sh-reason">x</div><p id="p">y</p><button class="sh-refresh">r</button></div>',
  );
  const c = must(document.getElementById("c"));
  const pill = must(document.querySelector(".sh-reason"));
  const p = must(document.getElementById("p"));
  const refresh = must(document.querySelector(".sh-refresh"));
  expect(
    isOwnMutation({ target: c, addedNodes: [pill], removedNodes: [] }),
  ).toBe(true);
  expect(
    isOwnMutation({ target: c, addedNodes: [p], removedNodes: [pill] }),
  ).toBe(false);
  expect(
    isOwnMutation({
      target: must(pill.firstChild),
      addedNodes: [],
      removedNodes: [],
    }),
  ).toBe(true);
  expect(
    isOwnMutation({ target: refresh, addedNodes: [], removedNodes: [] }),
  ).toBe(true);
  expect(
    isOwnMutation({
      target: must(p.firstChild),
      addedNodes: [],
      removedNodes: [],
    }),
  ).toBe(false);
  expect(isOwnMutation({ target: c, addedNodes: [], removedNodes: [] })).toBe(
    false,
  );
});

it("isOwnMutation treats a detached removed pill as own", () => {
  const document = parseHTML('<div id="c"></div>');
  const pill = document.createElement("div");
  pill.className = "sh-reason";
  expect(
    isOwnMutation({
      target: must(document.getElementById("c")),
      addedNodes: [],
      removedNodes: [pill],
    }),
  ).toBe(true);
});

afterEach(() => {
  vi.useRealTimers();
});

it("debounce collapses rapid calls", () => {
  vi.useFakeTimers();
  let n = 0;
  const f = debounce(() => {
    n++;
  }, 20);
  f();
  f();
  f();
  vi.advanceTimersByTime(19);
  expect(n).toBe(0);
  vi.advanceTimersByTime(31);
  expect(n).toBe(1);
});

it("debounce with maxWait fires during a continuous stream of calls", () => {
  vi.useFakeTimers();
  let n = 0;
  const f = debounce(
    () => {
      n++;
    },
    30,
    60,
  );
  const timer = setInterval(f, 10);
  vi.advanceTimersByTime(150);
  clearInterval(timer);
  expect(n, `fired ${n} times while calls kept coming`).toBeGreaterThanOrEqual(
    2,
  );
});

it("debounce cancel drops the pending call", () => {
  vi.useFakeTimers();
  let n = 0;
  const f = debounce(() => {
    n++;
  }, 20);
  f();
  f.cancel();
  vi.advanceTimersByTime(100);
  expect(n).toBe(0);
  f();
  vi.advanceTimersByTime(20);
  expect(n).toBe(1);
});
