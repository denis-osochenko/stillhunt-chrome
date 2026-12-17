// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { contrast } from "../../test/helpers/contrast";
import { must } from "../../test/helpers/must";
import { isOwnMutation } from "./observe";
import {
  createButton,
  createPill,
  pillText,
  setButton,
  setPill,
  shadowOf,
  type ButtonState,
} from "./ui";

const loaded: ButtonState = {
  kind: "loaded",
  label: "Tracker",
  description: "Tracker loaded 14:05, 212 rows. Click to reload.",
};

it("pillText returns the rendered reason and the light DOM stays empty", () => {
  const pill = createPill(document);
  setPill(pill, "strong", "Already applied", false);
  expect(pillText(pill)).toBe("Already applied");
  expect(pill.classList.contains("sh-reason")).toBe(true);
  expect(pill.textContent).toBe("");
  expect(pill.shadowRoot).toBeNull(); // closed
  expect(pill.title).toBe("");
  setPill(pill, "light", "Company in tracker", true);
  expect(pillText(pill)).toBe("Company in tracker");
  expect(pill.textContent).toBe("");
});

it("a dark pill sets data-sh-theme on the host", () => {
  const pill = createPill(document);
  setPill(pill, "strong", "x", true);
  expect(pill.getAttribute("data-sh-theme")).toBe("dark");
  setPill(pill, "strong", "x", false);
  expect(pill.hasAttribute("data-sh-theme")).toBe(false);
});

it("the button state is in its label and description, not only in title", () => {
  const host = createButton(document);
  setButton(host, loaded, false);
  expect(host.classList.contains("sh-refresh")).toBe(true);
  expect(host.textContent).toBe("");
  const root = must(shadowOf(host));
  const button = must(root.querySelector("button"));
  expect(must(button.querySelector("[aria-hidden='true']")).textContent).toBe(
    "↻",
  );
  expect(button.textContent).toContain("Tracker");
  expect(button.getAttribute("aria-label")).toBe(loaded.description);
  expect(button.title).toBe(loaded.description);
  expect(must(root.querySelector("[aria-live='polite']")).textContent).toBe(
    loaded.description,
  );
  expect(host.classList.contains("sh-refresh-error")).toBe(false);
  setButton(
    host,
    { kind: "error", label: "Tracker error", description: "Tracker error: x" },
    true,
  );
  expect(button.textContent).toContain("Tracker error");
  expect(host.classList.contains("sh-refresh-error")).toBe(true);
  expect(host.getAttribute("data-sh-theme")).toBe("dark");
});

it("a click inside the button reaches the host", () => {
  const host = createButton(document);
  setButton(host, loaded, false);
  document.body.append(host);
  const on = vi.fn();
  host.addEventListener("click", on);
  must(shadowOf(host)?.querySelector("button")).click();
  expect(on).toHaveBeenCalledOnce();
  host.remove();
});

it("falls back to a <style> element without constructable stylesheets", () => {
  const pill = createPill(document);
  const root = must(shadowOf(pill));
  expect(root.adoptedStyleSheets).toHaveLength(1);
  expect(root.querySelector("style")).toBeNull();
  const win = document.defaultView as unknown as { CSSStyleSheet: unknown };
  const real = win.CSSStyleSheet;
  win.CSSStyleSheet = undefined;
  try {
    const p2 = createPill(document);
    const root2 = must(shadowOf(p2));
    expect(root2.adoptedStyleSheets).toHaveLength(0);
    expect(root2.querySelector("style")?.textContent).toContain(".pill");
  } finally {
    win.CSSStyleSheet = real;
  }
});

it("own shadow updates do not schedule a run", async () => {
  const pill = createPill(document);
  document.body.append(pill);
  const btn = createButton(document);
  document.body.append(btn);
  const records: MutationRecord[] = [];
  const mo = new MutationObserver((r) => records.push(...r));
  mo.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
  });
  try {
    setPill(pill, "strong", "a", false);
    setPill(pill, "light", "b", true);
    setButton(btn, loaded, true);
    await new Promise((r) => setTimeout(r, 0));
    expect(records.every((r) => isOwnMutation(r))).toBe(true);
  } finally {
    mo.disconnect();
    pill.remove();
    btn.remove();
  }
});

const css = readFileSync("src/core/ui.css", "utf8");
const block = (sel: string): string =>
  new RegExp(`${sel}\\s*{([^}]*)}`).exec(css)?.[1] ?? "";
const v = (b: string, name: string): string =>
  must(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, "i").exec(b)?.[1], name);

it.each([
  ["light", block(":host")],
  ["dark", block(':host\\(\\[data-sh-theme="dark"\\]\\)')],
])("every text/background pair in ui.css passes 4.5:1 (%s)", (_t, b) => {
  for (const [fg, bg] of [
    ["pill-strong-fg", "pill-strong-bg"],
    ["pill-light-fg", "pill-light-bg"],
    ["btn-fg", "btn-bg"],
    ["btn-error-fg", "btn-bg"],
  ] as const)
    expect(contrast(v(b, fg), v(b, bg)), fg).toBeGreaterThanOrEqual(4.5);
  // non-text contrast (WCAG 1.4.11): the button outline against its own background
  expect(contrast(v(b, "btn-border"), v(b, "btn-bg"))).toBeGreaterThanOrEqual(
    3,
  );
});

it("the live region is rewritten only when the meaning changes", () => {
  const host = createButton(document);
  const live = must(shadowOf(host)?.querySelector(".live"));
  const at = (time: string, rows: number): ButtonState => ({
    kind: "loaded",
    label: "Tracker",
    description: `Tracker loaded ${time}, ${rows} rows. Click to reload.`,
    announce: `loaded:${rows}`,
  });
  setButton(host, at("14:00", 5), false);
  const first = live.textContent;
  setButton(host, at("14:05", 5), false); // routine reload
  expect(live.textContent).toBe(first);
  setButton(host, at("14:10", 6), false); // row count changed
  expect(live.textContent).toContain("14:10");
  setButton(
    host,
    { kind: "error", label: "Tracker error", description: "Tracker error: x" },
    false,
  );
  expect(live.textContent).toBe("Tracker error: x");
});

it("dark colours are the specified values", () => {
  const b = block(':host\\(\\[data-sh-theme="dark"\\]\\)');
  expect([
    v(b, "pill-strong-bg"),
    v(b, "pill-strong-fg"),
    v(b, "pill-light-bg"),
    v(b, "pill-light-fg"),
    v(b, "btn-bg"),
    v(b, "btn-fg"),
  ]).toEqual([
    "#3a3a3a",
    "#e6e6e6",
    "#4a3a10",
    "#ffe2a6",
    "#2b2b2b",
    "#f0f0f0",
  ]);
  expect(css).toMatch(/:focus-visible\s*{[^}]*outline:\s*2px/);
});

it("the error button is amber, not red", () => {
  expect(css).toContain("--btn-error-fg: #8a5a12");
  expect(css).not.toContain("#c0392b");
});
