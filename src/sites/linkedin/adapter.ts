import type { JobCard, JobFlag, SiteAdapter } from "../types";
import {
  APPLIED,
  JOB_URL_PREFIX,
  POSTED,
  SAVED,
  VERIFIED_SUFFIX,
  VIEWED,
} from "./strings";
import {
  CARD,
  CARD_PREFIX,
  FIRST_STATUS_P,
  findCardElements,
  findContainer,
  countCandidates,
  flexItemOf,
  isEnglish,
  slotOf,
} from "./selectors";
import { extendDateFilter } from "./date-options";
import { parseAgeMinutes } from "./time";
import { canonicalUrl } from "./url";

const ORDER_HEADER = 0;
const ORDER_TRAILING = 100000;

/** Fixed token for muted text; the content layer renders it as a CSS color. */
export const SECONDARY_TEXT = "rgba(128, 128, 128, 0.9)";

const text = (el: Element | null | undefined): string =>
  (el?.textContent ?? "").trim();

function flagOf(s: string): JobFlag | null {
  if (s === VIEWED) return "viewed";
  if (s === SAVED) return "saved";
  if (APPLIED.test(s)) return "applied";
  return null;
}

function readCard(el: Element): JobCard | null {
  if (!el.matches(CARD)) return null;
  const ps = [...el.querySelectorAll("p")];
  const visibleTitle = ps[0] && ps[0].querySelector('span[aria-hidden="true"]');
  const title = visibleTitle
    ? text(visibleTitle)
    : text(ps[0]).replace(VERIFIED_SUFFIX, "");
  const company = text(ps[1]);
  const posted = [...el.querySelectorAll("span")].find((s) =>
    POSTED.test(text(s)),
  );
  const postedMinutesAgo = posted ? parseAgeMinutes(text(posted)) : null;
  const flags: JobCard["flags"] = [];
  for (const p of ps.slice(FIRST_STATUS_P)) {
    const f = flagOf(text(p));
    if (f && !flags.includes(f)) flags.push(f);
  }
  const jobId = el.getAttribute("componentkey")?.slice(CARD_PREFIX.length);
  const url = jobId && canonicalUrl(`${JOB_URL_PREFIX}${jobId}/`);
  if (!jobId || !url) return null;
  return {
    company,
    title,
    jobId,
    url,
    postedMinutesAgo,
    flags,
  };
}

/**
 * Visual order without moving LinkedIn's nodes: header children 0, card at rank r → 2r+1,
 * anything between a card and the next card (its <hr>) shares the card's value, rest last.
 */
function reorder(list: Element, cards: Element[]): void {
  const slots = cards.map((c) => slotOf(c, list));
  const orderBySlot = new Map<Element, number>();
  slots.forEach((s, r) => {
    if (s) orderBySlot.set(s, 2 * r + 1);
  });
  const kids = [...list.children];
  let lastCardAt = -1;
  kids.forEach((k, i) => {
    if (orderBySlot.has(k)) lastCardAt = i;
  });
  let current = ORDER_HEADER;
  kids.forEach((kid, i) => {
    const order = orderBySlot.get(kid);
    if (order !== undefined) current = order;
    else if (i > lastCardAt && !(i === lastCardAt + 1 && kid.tagName === "HR"))
      current = ORDER_TRAILING;
    const item = flexItemOf(kid);
    if (item.style.order !== String(current))
      item.style.order = String(current);
  });
}

function resetOrder(list: Element): void {
  for (const kid of list.children) {
    const el = flexItemOf(kid);
    el.style.removeProperty("order");
    if (!el.getAttribute("style")) el.removeAttribute("style");
  }
}

function luminance(color: string): number | null {
  const m =
    /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?\s*\)$/.exec(
      color.trim(),
    );
  if (!m) return null;
  if (m[4] !== undefined && Number(m[4]) === 0) return null;
  return (
    (0.2126 * Number(m[1]) + 0.7152 * Number(m[2]) + 0.0722 * Number(m[3])) /
    255
  );
}

export const linkedinAdapter: SiteAdapter = {
  id: "linkedin",
  name: "LinkedIn",
  flagLabels: { viewed: "Viewed", saved: "Saved", applied: "Applied" },
  findResultsList: findContainer,
  findCards: findCardElements,
  readCard,
  canonicalUrl,
  languageSupported: isEnglish,
  countCardCandidates: countCandidates,
  mountPoints(card, list) {
    const slot = slotOf(card, list);
    if (!slot) return null;
    return { reasonAfter: card, border: flexItemOf(slot) };
  },
  reorder,
  resetOrder,
  extendPage: (doc) => extendDateFilter(doc),
  theme() {
    const style = getComputedStyle(document.body);
    const lum = luminance(style.backgroundColor);
    return {
      dark: lum !== null && lum < 0.5,
      font: style.fontFamily,
      secondaryText: SECONDARY_TEXT,
    };
  },
};
