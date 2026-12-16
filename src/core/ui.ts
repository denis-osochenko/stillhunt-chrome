import uiCss from "./ui.css?inline";

/** Closed shadow roots keep tracker text out of the page's reach; this map is our only handle. */
const shadows = new WeakMap<Element, ShadowRoot>();
const sheets = new WeakMap<object, CSSStyleSheet>();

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
  const pill = doc.createElement("span");
  pill.className = "pill";
  root.append(pill);
  return host;
}

export function setPill(
  host: Element,
  level: "strong" | "light",
  text: string,
  dark: boolean,
): void {
  const pill = shadows.get(host)?.querySelector(".pill");
  if (!pill) return;
  host.classList.remove("sh-reason-strong", "sh-reason-light");
  host.classList.add(`sh-reason-${level}`);
  markTheme(host, dark);
  pill.setAttribute("data-level", level);
  if (pill.textContent !== text) pill.textContent = text;
}

export function pillText(host: Element): string {
  return shadows.get(host)?.querySelector(".pill")?.textContent ?? "";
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
