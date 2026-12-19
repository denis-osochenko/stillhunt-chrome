import type { Badge } from "./classify";
import uiCss from "./ui.css?inline";

/** Closed shadow roots keep tracker text out of the page's reach; this map is our only handle. */
const shadows = new WeakMap<Element, ShadowRoot>();
const sheets = new WeakMap<object, CSSStyleSheet>();
/** One observer per document; it watches every chip there and refits it when its width changes. */
const observers = new WeakMap<object, ResizeObserver>();

export type ButtonState = {
  kind:
    "loaded" | "setup" | "signin" | "error" | "reload" | "layout" | "language";
  label: string;
  description: string;
  /** Announced only when this changes (default: the description); keeps routine reloads quiet. */
  announce?: string;
};

/** The host's shadow root (for tests and our own code; the page cannot get it). */
export const shadowOf = (host: Element): ShadowRoot | undefined =>
  shadows.get(host);

function styleRoot(root: ShadowRoot, doc: Document): void {
  const Sheet = doc.defaultView?.CSSStyleSheet;
  if (Sheet && "adoptedStyleSheets" in root) {
    try {
      let sheet = sheets.get(doc);
      if (!sheet) {
        sheet = new Sheet();
        sheet.replaceSync(uiCss);
        sheets.set(doc, sheet);
      }
      root.adoptedStyleSheets = [sheet];
      return;
    } catch {
      /* fall through to a <style> element */
    }
  }
  const style = doc.createElement("style");
  style.textContent = uiCss;
  root.append(style);
}

function shell(doc: Document, className: string): [HTMLElement, ShadowRoot] {
  const host = doc.createElement("div");
  host.className = className;
  const root = host.attachShadow({ mode: "closed" });
  shadows.set(host, root);
  styleRoot(root, doc);
  return [host, root];
}

function markTheme(host: Element, dark: boolean): void {
  if (dark) host.setAttribute("data-sh-theme", "dark");
  else host.removeAttribute("data-sh-theme");
}

export function createPill(doc: Document): HTMLElement {
  const [host, root] = shell(doc, "sh-reason");
  const chip = doc.createElement("span");
  chip.className = "chip";
  root.append(chip);
  return host;
}

/** What the chip shows: the sentence for assistive tech, the badge for the eyes. */
export interface ChipContent {
  level: "strong" | "light";
  reason: string;
  badge: Badge;
}

/** Changes whenever the visible chip would: text, kind and tone. */
export const chipKey = (reason: string, badge: Badge): string =>
  JSON.stringify([reason, badge]);

const TONE_PROPS = ["bg", "ink", "dot"] as const;

function paintTone(chip: HTMLElement, tone: Badge["tone"]): void {
  for (const theme of ["light", "dark"] as const)
    for (const prop of TONE_PROPS) {
      const name = `--tone-${prop}-${theme}`;
      if (tone) chip.style.setProperty(name, tone[theme][prop]);
      else chip.style.removeProperty(name);
    }
}

/** The last visible part is the one that gives way when the chip is narrower than its text. */
function fit(chip: Element): void {
  const face = chip.querySelector<HTMLElement>(".face");
  const last = face?.lastElementChild as HTMLElement | null | undefined;
  if (!face || !last) return;
  const clipped = last.scrollWidth > last.clientWidth;
  if (last.hasAttribute("data-clipped") !== clipped)
    last.toggleAttribute("data-clipped", clipped);
  const title = clipped
    ? [...face.children].map((p) => p.textContent).join(" · ")
    : "";
  if ((face.getAttribute("title") ?? "") !== title) {
    if (title) face.setAttribute("title", title);
    else face.removeAttribute("title");
  }
}

function watch(chip: HTMLElement): void {
  const doc = chip.ownerDocument;
  const RO = doc.defaultView?.ResizeObserver;
  if (!RO) return;
  let observer = observers.get(doc);
  if (!observer) {
    // A chip the page took away (LinkedIn drops cards as you scroll) reports once more, detached:
    // stop watching it then, or the observer would keep every removed chip alive.
    const o = new RO((entries) => {
      for (const e of entries)
        if (e.target.isConnected) fit(e.target);
        else o.unobserve(e.target);
    });
    observer = o;
    observers.set(doc, observer);
  }
  observer.observe(chip);
}

/** Take a pill out of the page; its chip stops being observed. */
export function removePill(host: Element): void {
  const chip = shadows.get(host)?.querySelector(".chip");
  if (chip) observers.get(host.ownerDocument)?.unobserve(chip);
  host.remove();
}

function renderChip(chip: HTMLElement, c: ChipContent): void {
  const doc = chip.ownerDocument;
  const { badge } = c;
  chip.setAttribute("data-kind", badge.kind);
  paintTone(chip, badge.tone);
  const status = doc.createElement("span");
  status.className = "seg status";
  status.setAttribute("aria-hidden", "true");
  if (badge.kind !== "linkedin") {
    const dot = doc.createElement("span");
    dot.className = "dot";
    status.append(dot);
  }
  status.append(badge.status);
  const parts: Element[] = [status];
  if (badge.details) {
    const details = doc.createElement("span");
    details.className = "seg details";
    details.setAttribute("aria-hidden", "true");
    details.textContent = badge.details;
    parts.push(details);
  }
  const sentence = doc.createElement("span");
  sentence.className = "sr";
  sentence.textContent = c.reason;
  // The face is what eyes see and carries the tooltip; the sentence is what assistive tech hears.
  const face = doc.createElement("span");
  face.className = "face";
  face.setAttribute("aria-hidden", "true");
  face.append(...parts);
  chip.replaceChildren(face, sentence);
  watch(chip);
  fit(chip);
}

export function setPill(host: Element, c: ChipContent, dark: boolean): void {
  const chip = shadows.get(host)?.querySelector<HTMLElement>(".chip");
  if (!chip) return;
  host.classList.remove("sh-reason-strong", "sh-reason-light");
  host.classList.add(`sh-reason-${c.level}`);
  markTheme(host, dark);
  const key = chipKey(c.reason, c.badge);
  if (chip.getAttribute("data-key") !== key) {
    chip.setAttribute("data-key", key);
    renderChip(chip, c);
  } else fit(chip);
}

/** The full sentence the chip carries (its hidden text). */
export function pillText(host: Element): string {
  return shadows.get(host)?.querySelector(".chip .sr")?.textContent ?? "";
}

/** What the chip last rendered, as `chipKey`; "" before the first render. */
export function pillKey(host: Element): string {
  return (
    shadows.get(host)?.querySelector(".chip")?.getAttribute("data-key") ?? ""
  );
}

/**
 * The host is a div: browsers refuse a shadow root on <button>. The real button lives inside the
 * root, so keyboard and screen readers get a native control; its clicks reach the host.
 */
export function createButton(doc: Document): HTMLElement {
  const [host, root] = shell(doc, "sh-refresh");
  const button = doc.createElement("button");
  button.type = "button";
  button.className = "btn";
  const glyph = doc.createElement("span");
  glyph.setAttribute("aria-hidden", "true");
  glyph.textContent = "↻";
  const label = doc.createElement("span");
  label.className = "label";
  button.append(glyph, " ", label);
  const live = doc.createElement("div");
  live.className = "live";
  live.setAttribute("role", "status");
  live.setAttribute("aria-live", "polite");
  root.append(button, live);
  return host;
}

export function setButton(
  host: Element,
  state: ButtonState,
  dark: boolean,
): void {
  const root = shadows.get(host);
  const button = root?.querySelector("button");
  const label = root?.querySelector(".label");
  const live = root?.querySelector(".live");
  if (!button || !label || !live) return;
  markTheme(host, dark);
  host.classList.toggle("sh-refresh-error", state.kind !== "loaded");
  button.setAttribute("data-kind", state.kind);
  button.setAttribute("aria-label", state.description);
  button.title = state.description;
  label.textContent = state.label;
  const key = `${state.kind}:${state.announce ?? state.description}`;
  if (live.getAttribute("data-key") !== key) {
    live.setAttribute("data-key", key);
    live.textContent = state.description;
  }
}
