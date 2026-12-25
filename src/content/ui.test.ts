// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { contrast } from "@@/test/helpers/contrast";
import { must } from "@@/test/helpers/must";
import type { Badge } from "./classify";
import { toneFromColour } from "@/tracker/tone";
import { isOwnMutation } from "./observe";
import {
  createButton,
  createPill,
  pillKey,
  pillText,
  removePill,
  setButton,
  setPill,
  shadowOf,
  type ButtonState,
} from "./ui";

type Cb = (entries: { target: Element }[]) => void;
/** Every ResizeObserver ui.ts creates. happy-dom has a real one, and ui.ts keeps its observer per document for good, so the stub is installed before any test runs. */
const observers: { cb: Cb; seen: Set<Element> }[] = [];
(
  document.defaultView as unknown as { ResizeObserver: unknown }
).ResizeObserver = class {
  seen = new Set<Element>();
  constructor(public cb: Cb) {
    observers.push(this);
  }
  observe(e: Element) {
    this.seen.add(e);
  }
  unobserve(e: Element) {
    this.seen.delete(e);
  }
};

const loaded: ButtonState = {
  kind: "loaded",
  label: "Tracker",
  description: "Tracker loaded 14:05, 212 rows. Click to reload.",
};

const tone: Badge["tone"] = {
  light: { bg: "#d9f0e0", ink: "#1d5a31", dot: "#2f8f4e" },
  dark: { bg: "#1f3a29", ink: "#a8e6bd", dot: "#5fc27f" },
};
const tracked: Badge = {
  status: "Applied",
  details: "added 30 Oct · Viewed",
  tone,
  kind: "tracked",
};
const chipOf = (host: Element): Element =>
  must(shadowOf(host)?.querySelector(".chip"));
const chip = (level: "strong" | "light", reason: string, badge: Badge) => ({
  level,
  reason,
  badge,
});

it("renders the split chip: both parts hidden from assistive tech, the sentence hidden visually", () => {
  const pill = createPill(document);
  const reason = "In tracker: Applied · added 30 Oct · Viewed";
  setPill(pill, chip("strong", reason, tracked), false);
  const c = chipOf(pill);
  const status = must(c.querySelector(".seg.status"));
  const details = must(c.querySelector(".seg.details"));
  expect(status.textContent).toBe("Applied");
  expect(status.getAttribute("aria-hidden")).toBe("true");
  expect(status.querySelector(".dot")).not.toBeNull();
  expect(details.textContent).toBe("added 30 Oct · Viewed");
  expect(details.getAttribute("aria-hidden")).toBe("true");
  const sr = must(c.querySelector(".sr"));
  expect(sr.textContent).toBe(reason);
  expect(sr.hasAttribute("aria-hidden")).toBe(false);
  expect(pillText(pill)).toBe(reason);
  expect(c.getAttribute("data-kind")).toBe("tracked");
  // closed root: the page sees nothing
  expect(pill.classList.contains("sh-reason")).toBe(true);
  expect(pill.textContent).toBe("");
  expect(pill.shadowRoot).toBeNull();
  expect(pill.title).toBe("");
});

it("tone colours go on the chip as custom properties", () => {
  const pill = createPill(document);
  setPill(pill, chip("strong", "r", tracked), false);
  const style = (chipOf(pill) as HTMLElement).style;
  expect(style.getPropertyValue("--tone-bg-light")).toBe("#d9f0e0");
  expect(style.getPropertyValue("--tone-ink-light")).toBe("#1d5a31");
  expect(style.getPropertyValue("--tone-dot-light")).toBe("#2f8f4e");
  expect(style.getPropertyValue("--tone-bg-dark")).toBe("#1f3a29");
  expect(style.getPropertyValue("--tone-ink-dark")).toBe("#a8e6bd");
  expect(style.getPropertyValue("--tone-dot-dark")).toBe("#5fc27f");
  setPill(pill, chip("strong", "r", { ...tracked, tone: null }), false);
  expect(style.getPropertyValue("--tone-bg-light")).toBe("");
  expect(style.getPropertyValue("--tone-dot-dark")).toBe("");
});

it("a badge without details has no right part", () => {
  const pill = createPill(document);
  setPill(pill, chip("strong", "r", { ...tracked, details: "" }), false);
  expect(chipOf(pill).querySelector(".details")).toBeNull();
});

it("site chips have no dot; company chips have a ring dot", () => {
  const pill = createPill(document);
  const siteBadge: Badge = {
    status: "Viewed on LinkedIn",
    details: "",
    tone: null,
    kind: "site",
  };
  setPill(pill, chip("strong", "Viewed on LinkedIn", siteBadge), false);
  expect(chipOf(pill).querySelector(".dot")).toBeNull();
  expect(chipOf(pill).getAttribute("data-kind")).toBe("site");
  setPill(
    pill,
    chip("light", "r", { ...tracked, kind: "company", status: "Same company" }),
    false,
  );
  expect(chipOf(pill).querySelector(".dot")).not.toBeNull();
  expect(chipOf(pill).getAttribute("data-kind")).toBe("company");
  expect(css).toMatch(
    /\.chip\[data-kind="company"\] \.dot\s*{[^}]*width: 5px[^}]*border: 1\.5px solid/,
  );
  expect(css).toMatch(/\.dot\s*{[^}]*width: 7px[^}]*height: 7px/);
});

it("re-rendering identical content writes nothing; a tone change rewrites", () => {
  const pill = createPill(document);
  setPill(pill, chip("strong", "r", tracked), false);
  const first = chipOf(pill).querySelector(".status");
  const key = pillKey(pill);
  setPill(pill, chip("strong", "r", tracked), true);
  expect(chipOf(pill).querySelector(".status")).toBe(first);
  const other = {
    ...tracked,
    tone: { ...must(tone), light: { ...must(tone).light, bg: "#ffffff" } },
  };
  setPill(pill, chip("strong", "r", other), true);
  expect(pillKey(pill)).not.toBe(key);
  expect(chipOf(pill).querySelector(".status")).not.toBe(first);
});

it("a dark pill sets data-sh-theme on the host", () => {
  const pill = createPill(document);
  setPill(pill, chip("strong", "x", tracked), true);
  expect(pill.getAttribute("data-sh-theme")).toBe("dark");
  setPill(pill, chip("strong", "x", tracked), false);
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
    expect(root2.querySelector("style")?.textContent).toContain(".chip");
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
    setPill(pill, chip("strong", "a", tracked), false);
    setPill(pill, chip("light", "b", { ...tracked, details: "" }), true);
    setButton(btn, loaded, true);
    await new Promise((r) => setTimeout(r, 0));
    expect(records.every((r) => isOwnMutation(r))).toBe(true);
  } finally {
    mo.disconnect();
    pill.remove();
    btn.remove();
  }
});

const css = readFileSync("src/content/ui.css", "utf8");
const block = (sel: string): string =>
  new RegExp(`${sel}\\s*{([^}]*)}`).exec(css)?.[1] ?? "";
const v = (b: string, name: string): string =>
  must(new RegExp(`--${name}:\\s*(#[0-9a-f]{6})`, "i").exec(b)?.[1], name);

it.each([
  ["light", block(":host")],
  ["dark", block(':host\\(\\[data-sh-theme="dark"\\]\\)')],
])("every text/background pair in ui.css passes 4.5:1 (%s)", (_t, b) => {
  for (const [fg, bg] of [
    ["btn-fg", "btn-bg"],
    ["btn-error-fg", "btn-bg"],
  ] as const)
    expect(contrast(v(b, fg), v(b, bg)), fg).toBeGreaterThanOrEqual(4.5);
  // non-text contrast (WCAG 1.4.11): the button outline against its own background
  expect(contrast(v(b, "btn-border"), v(b, "btn-bg"))).toBeGreaterThanOrEqual(
    3,
  );
});

/** Flattens an rgba(r,g,b,a) over an opaque #rrggbb background. */
function over(fg: string, bg: string): string {
  const m = must(/rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/.exec(fg));
  const a = Number(m[4]);
  const hex = (i: number, c: string) =>
    Math.round(Number(c) * a + parseInt(bg.slice(i, i + 2), 16) * (1 - a))
      .toString(16)
      .padStart(2, "0");
  return `#${hex(1, must(m[1]))}${hex(3, must(m[2]))}${hex(5, must(m[3]))}`;
}

it.each([
  ["light", block(":host"), "#ffffff"],
  ["dark", block(':host\\(\\[data-sh-theme="dark"\\]\\)'), "#1b1f23"],
])("chip details text passes 4.5:1 on the page (%s)", (_t, b, page) => {
  const fg = must(/--chip-fg:\s*(rgba\([^)]*\))/.exec(b)?.[1]);
  expect(contrast(over(fg, page), page)).toBeGreaterThanOrEqual(4.5);
});

it.each([
  ["light", "#eceae4", "#3f4a46", "#7a8580"],
  ["dark", "#2c3230", "#d6dcd9", "#9aa5a0"],
])(
  "the neutral chip fallbacks are the specified values and readable (%s)",
  (t, bg, ink, dot) => {
    for (const [name, value] of [
      ["bg", bg],
      ["ink", ink],
      ["dot", dot],
    ] as const)
      expect(css).toContain(`var(--tone-${name}-${t}, ${value})`);
    expect(contrast(must(ink), must(bg))).toBeGreaterThanOrEqual(4.5);
  },
);

it("toneFromColour output is readable in the chip, in both themes", () => {
  for (const hex of ["#ff0000", "#2e7d32", "#fbbc04", "#9e9e9e", "#4285f4"]) {
    const t = must(toneFromColour(hex));
    for (const th of [t.light, t.dark]) {
      expect(contrast(th.ink, th.bg)).toBeGreaterThanOrEqual(4.5);
    }
  }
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
  expect([v(b, "btn-bg"), v(b, "btn-fg")]).toEqual(["#2b2b2b", "#f0f0f0"]);
  expect(css).toMatch(/:focus-visible\s*{[^}]*outline:\s*2px/);
  expect(css).not.toContain("--pill-");
});

it("the error button is amber, not red", () => {
  expect(css).toContain("--btn-error-fg: #8a5a12");
  expect(css).not.toContain("#c0392b");
});

it("the tone fallbacks resolve on the chip, where the tone properties are set", () => {
  // Custom properties set on .chip are invisible to :host, so --chip-* must be declared on .chip.
  expect(block("\\.chip")).toContain("--chip-bg: var(--tone-bg-light");
  expect(block(':host\\(\\[data-sh-theme="dark"\\]\\) \\.chip')).toContain(
    "--chip-bg: var(--tone-bg-dark",
  );
  expect(block(":host")).not.toContain("--chip-bg");
});

it("a site-only chip is quiet: outline only, regular weight, muted text", () => {
  const status = block('\\.chip\\[data-kind="site"\\] \\.status');
  expect(status).toMatch(/background:\s*transparent/);
  expect(status).toMatch(/font-weight:\s*400/);
  expect(status).toMatch(/color:\s*var\(--chip-fg\)/);
  expect(block('\\.chip\\[data-kind="site"\\]')).toMatch(
    /box-shadow:\s*inset 0 0 0 1px var\(--chip-line\)/,
  );
  expect(v(block(":host"), "chip-line")).toBeTruthy();
  expect(
    v(block(':host\\(\\[data-sh-theme="dark"\\]\\)'), "chip-line"),
  ).toBeTruthy();
});

describe("one line: clipped text fades and the full text is the tooltip", () => {
  beforeEach(() => {
    for (const o of observers) o.seen.clear();
  });
  afterEach(() => {
    for (const p of document.querySelectorAll(".sh-reason")) p.remove();
  });
  /** On the page, as in real use: a detached chip is unobserved instead of refitted. */
  const attached = () => {
    const p = createPill(document);
    document.body.append(p);
    return p;
  };
  /** happy-dom has no layout: say how wide a part's text is and how much room it has. */
  const size = (el: Element, scroll: number, client: number) => {
    Object.defineProperty(el, "scrollWidth", {
      value: scroll,
      configurable: true,
    });
    Object.defineProperty(el, "clientWidth", {
      value: client,
      configurable: true,
    });
  };
  const face = (pill: Element) => must(chipOf(pill).querySelector(".face"));
  const siteBadge: Badge = {
    status: "Viewed on LinkedIn",
    details: "",
    tone: null,
    kind: "site",
  };
  const resize = () => {
    for (const o of observers) o.cb([...o.seen].map((target) => ({ target })));
  };

  it("wraps both parts in one aria-hidden face; the sentence stays outside it", () => {
    const pill = attached();
    setPill(pill, chip("strong", "In tracker: Applied", tracked), false);
    const f = face(pill);
    expect(f.getAttribute("aria-hidden")).toBe("true");
    expect(f.querySelectorAll(".seg")).toHaveLength(2);
    expect(f.querySelector(".sr")).toBeNull();
    expect(pillText(pill)).toBe("In tracker: Applied");
  });

  it("a clipped details part is marked and the face gets the joined text as title", () => {
    const pill = attached();
    setPill(pill, chip("strong", "r", tracked), false);
    const details = must(chipOf(pill).querySelector(".details"));
    size(details, 200, 80);
    resize();
    expect(details.hasAttribute("data-clipped")).toBe(true);
    expect(face(pill).getAttribute("title")).toBe(
      "Applied · added 30 Oct · Viewed",
    );
    expect(
      must(chipOf(pill).querySelector(".status")).hasAttribute("data-clipped"),
    ).toBe(false);
  });

  it("a part that fits gets neither marker nor title", () => {
    const pill = attached();
    setPill(pill, chip("strong", "r", tracked), false);
    size(must(chipOf(pill).querySelector(".details")), 80, 80);
    resize();
    expect(chipOf(pill).querySelector("[data-clipped]")).toBeNull();
    expect(face(pill).hasAttribute("title")).toBe(false);
  });

  it("a site chip clips its status part", () => {
    const pill = attached();
    setPill(pill, chip("strong", "Viewed on LinkedIn", siteBadge), false);
    const status = must(chipOf(pill).querySelector(".status"));
    size(status, 150, 90);
    resize();
    expect(status.hasAttribute("data-clipped")).toBe(true);
    expect(face(pill).getAttribute("title")).toBe("Viewed on LinkedIn");
  });

  it("a size change that makes it fit removes both; a later squeeze brings them back", () => {
    const pill = attached();
    setPill(pill, chip("strong", "r", tracked), false);
    const details = must(chipOf(pill).querySelector(".details"));
    size(details, 200, 80);
    resize();
    size(details, 200, 200);
    resize();
    expect(details.hasAttribute("data-clipped")).toBe(false);
    expect(face(pill).hasAttribute("title")).toBe(false);
    size(details, 200, 100);
    resize();
    expect(face(pill).hasAttribute("title")).toBe(true);
  });

  it("re-setting the same content refits without rebuilding", () => {
    const pill = attached();
    setPill(pill, chip("strong", "r", tracked), false);
    const f = face(pill);
    size(must(chipOf(pill).querySelector(".details")), 200, 80);
    setPill(pill, chip("strong", "r", tracked), false);
    expect(face(pill)).toBe(f);
    expect(f.getAttribute("title")).toBe("Applied · added 30 Oct · Viewed");
  });

  it("one observer per document watches every chip; removePill stops watching", () => {
    const a = createPill(document);
    const b = createPill(document);
    setPill(a, chip("strong", "r", tracked), false);
    setPill(b, chip("strong", "r", tracked), false);
    expect(observers).toHaveLength(1);
    expect(observers[0]?.seen.size).toBe(2);
    document.body.append(a);
    removePill(a);
    expect(observers[0]?.seen.has(chipOf(a))).toBe(false);
    expect(observers[0]?.seen.has(chipOf(b))).toBe(true);
    expect(a.isConnected).toBe(false);
  });

  it("a chip the page removed is no longer watched (no leak of detached chips)", () => {
    const a = createPill(document);
    setPill(a, chip("strong", "r", tracked), false);
    document.body.append(a);
    const o = must(observers[0]);
    expect(o.seen.has(chipOf(a))).toBe(true);
    a.remove(); // the site drops the card; removePill never runs
    o.cb([{ target: chipOf(a) }]);
    expect(o.seen.has(chipOf(a))).toBe(false);
  });

  it("works without ResizeObserver", () => {
    const bare = document.implementation.createHTMLDocument("");
    const pill = createPill(bare);
    expect(() =>
      setPill(pill, chip("strong", "r", tracked), false),
    ).not.toThrow();
  });

  it("ui.css keeps the chip on one line, shrinks only the last part and fades only when clipped", () => {
    expect(block("\\.seg")).toMatch(/white-space: nowrap/);
    expect(block("\\.seg:not\\(:last-child\\)")).toMatch(/flex: none/);
    const last = block("\\.seg:last-child");
    expect(last).toMatch(/flex: 0 1 auto/);
    expect(last).toMatch(/min-width: 0/);
    expect(last).toMatch(/overflow: hidden/);
    expect(block("\\.chip")).toMatch(/max-width: 100%/);
    expect(block("\\.seg\\[data-clipped\\]")).toMatch(
      /mask-image: linear-gradient/,
    );
    expect(block("\\.seg\\[data-clipped\\]")).toMatch(/-webkit-mask-image/);
    expect(css.match(/mask-image/g)).toHaveLength(2);
    expect(readFileSync("src/content/style.css", "utf8")).toMatch(
      /\.sh-reason\s*{[^}]*(?<![-\w])width: calc\(100% - 32px\)/,
    );
  });
});

it("the chip's box never widens its card and lets clicks through; only the chip takes them", () => {
  const page = readFileSync("src/content/style.css", "utf8");
  const host = /\.sh-reason\s*{([^}]*)}/.exec(page)?.[1] ?? "";
  expect(host).toMatch(/contain:\s*inline-size/);
  expect(host).toMatch(/display:\s*block/);
  expect(host).toMatch(/width:\s*calc\(100% - 32px\)/);
  expect(host).toMatch(/pointer-events:\s*none/);
  expect(block("\\.chip")).toMatch(/pointer-events:\s*auto/);
});

it("a normal button can carry the withdrawn-access hover text (Excel PRD §7.1)", () => {
  const host = createButton(document);
  const text = "Showing the copy from 14:05. Open the app to update it.";
  setButton(
    host,
    { kind: "loaded", label: "Tracker", description: text },
    false,
  );
  const button = must(shadowOf(host)?.querySelector("button"));
  expect(button.title).toBe(text);
  expect(button.getAttribute("aria-label")).toBe(text);
  expect(host.classList.contains("sh-refresh-error")).toBe(false);
});
