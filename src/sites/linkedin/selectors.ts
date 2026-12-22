// Every LinkedIn-specific selector lives in this file.
const CONTAINER =
  '[data-testid="lazy-column"][componentkey="SearchResultsMainContent"]';
const CONTAINER_FALLBACK = '[data-testid="lazy-column"]';
export const CARD_PREFIX = "job-card-component-ref-";
export const CARD = `div[role="button"][componentkey^="${CARD_PREFIX}"]`;
export const FIRST_STATUS_P = 2; // p[0] title, p[1] company; labels live in the rows after them

export function findContainer(root: ParentNode): HTMLElement | null {
  const main = root.querySelector<HTMLElement>(CONTAINER);
  if (main) return main;
  for (const el of root.querySelectorAll<HTMLElement>(CONTAINER_FALLBACK)) {
    if (el.querySelector(CARD)) return el;
  }
  return null;
}

/** Filter dropdowns are popovers; the "All filters" panel is not. */
export const DROPDOWN = "[popover]";
export const DATE_RADIO = 'input[type="radio"][aria-label^="Past "]';

const CANDIDATE = '[componentkey*="job-card"], a[href*="/jobs/view/"]';

/** List children that look like job cards (by key or job link), readable or not. */
export function countCandidates(list: Element): number {
  let n = 0;
  for (const slot of list.children)
    if (slot.matches(CANDIDATE) || slot.querySelector(CANDIDATE)) n++;
  return n;
}

/** Empty or English; the card reader only knows English labels. */
export function isEnglish(doc: Document): boolean {
  const lang = (doc.documentElement.getAttribute("lang") ?? "")
    .trim()
    .toLowerCase();
  return lang === "" || lang === "en" || lang.startsWith("en-");
}

/** The element that actually takes part in flex layout (skips display: contents wrappers). */
export function flexItemOf(el: Element): HTMLElement {
  let cur = el;
  while (
    cur.getAttribute("data-display-contents") === "true" &&
    cur.firstElementChild
  ) {
    cur = cur.firstElementChild;
  }
  return cur as HTMLElement;
}

/** The direct child of the results list that holds this card. */
export function slotOf(card: Element, list: Element): Element | null {
  let cur: Element | null = card;
  while (cur && cur.parentElement !== list) cur = cur.parentElement;
  return cur;
}

export function findCardElements(root: ParentNode): HTMLElement[] {
  const list = findContainer(root);
  if (!list) return [];
  const cards: HTMLElement[] = [];
  for (const slot of list.children) {
    const button = (
      slot.matches(CARD) ? slot : slot.querySelector(CARD)
    ) as HTMLElement | null;
    if (button) cards.push(button);
  }
  return cards;
}
