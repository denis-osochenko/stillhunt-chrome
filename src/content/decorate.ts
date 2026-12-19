import type { JobCard, SiteAdapter } from "@/sites/types";
import type { PageRow, PageTones } from "@/tracker/page-view";
import { classify, siteText, type Badge } from "./classify";
import { FRESH_MINUTES, isFresh, sortCards } from "./time";
import { chipKey, createPill, pillKey, removePill, setPill } from "./ui";

const DIM_CLASS = { strong: "sh-dim-strong", light: "sh-dim-light" } as const;

export interface DecorateStats {
  cards: number;
  strong: number;
  light: number;
  fresh: number;
  unrecognized: boolean;
}

type Level = "none" | "strong" | "light";

interface Rendered {
  level: Level;
  reason: string | null;
  /** chipKey of the badge: changes with the text or the tone. */
  key: string | null;
  fresh: boolean;
  dark: boolean;
}

export interface DecorateMemory {
  /** Last seen age per card; it keeps growing with time after the site stops showing it. */
  ages: Map<string, { minutes: number; seenAt: number }>;
  /** What was last written for each card element. */
  rendered: WeakMap<Element, Rendered>;
}

export const MAX_AGES = 2000;

export function createMemory(): DecorateMemory {
  return { ages: new Map(), rendered: new WeakMap() };
}

interface Read {
  el: Element;
  card: JobCard;
  border: Element;
  reasonAfter: Element;
  /** Grows with time once the site stops showing it: drives freshness. */
  ageMinutes: number | null;
  /** The age the site last showed, never grown: the sort key, so a click does not move a card. */
  sortMinutes: number | null;
}

const memoryKey = (c: JobCard): string =>
  c.jobId ?? `${c.company}\u0000${c.title}`;

function remember(
  memory: DecorateMemory,
  key: string,
  minutes: number,
  now: number,
): void {
  memory.ages.delete(key); // re-insert so the oldest entry is first
  memory.ages.set(key, { minutes, seenAt: now });
  if (memory.ages.size > MAX_AGES) {
    const oldest = memory.ages.keys().next();
    if (!oldest.done) memory.ages.delete(oldest.value);
  }
}

function clear(r: Read): void {
  r.el.classList.remove(DIM_CLASS.strong, DIM_CLASS.light);
  r.border.classList.remove("sh-fresh");
  for (const pill of r.border.querySelectorAll(".sh-reason")) removePill(pill);
}

function addPill(
  r: Read,
  level: "strong" | "light",
  reason: string,
  badge: Badge,
  dark: boolean,
): void {
  const pill = createPill(r.el.ownerDocument);
  setPill(pill, { level, reason, badge }, dark);
  r.reasonAfter.after(pill);
}

/** True when the DOM still shows exactly what was rendered (the page may have undone it). */
function intact(r: Read, want: Rendered): boolean {
  const dim = want.level === "none" ? null : DIM_CLASS[want.level];
  if (r.el.classList.contains(DIM_CLASS.strong) !== (dim === DIM_CLASS.strong))
    return false;
  if (r.el.classList.contains(DIM_CLASS.light) !== (dim === DIM_CLASS.light))
    return false;
  if (r.border.classList.contains("sh-fresh") !== want.fresh) return false;
  const pills = r.border.querySelectorAll(".sh-reason");
  if (pills.length !== (want.reason ? 1 : 0)) return false;
  const pill = pills[0];
  return !pill || pillKey(pill) === want.key;
}

/**
 * Classify, annotate, highlight and order all cards in the results list, through the adapter only.
 * Writes the DOM only where a card's level, reason or freshness changed. memory.ages keeps a
 * card's last seen age, because the site may replace "Posted N ago" with "Viewed" once the card is
 * clicked; the remembered age grows with the time since it was seen.
 */
export function decorate(
  adapter: SiteAdapter,
  list: Element,
  index: Map<string, PageRow[]>,
  memory: DecorateMemory,
  now: number,
  /** false: tracker matches only; no site flags, ages, freshness or reordering. */
  marks = true,
  /** add-page HLD §4: the fresh-post window, from the snapshot. */
  freshMinutes: number = FRESH_MINUTES,
  /** Label colours for the chip, from the snapshot. */
  tones: PageTones = {},
): DecorateStats {
  const stats: DecorateStats = {
    cards: 0,
    strong: 0,
    light: 0,
    fresh: 0,
    unrecognized: false,
  };
  const reads: Read[] = [];
  for (const el of adapter.findCards(list.ownerDocument)) {
    const read = adapter.readCard(el);
    const card =
      read && !marks ? { ...read, flags: [], postedMinutesAgo: null } : read;
    const mount = card && adapter.mountPoints(el, list);
    if (!card || !mount) continue;
    const key = memoryKey(card);
    let ageMinutes = card.postedMinutesAgo;
    let sortMinutes = ageMinutes;
    if (!marks) ageMinutes = sortMinutes = null;
    else if (ageMinutes !== null) remember(memory, key, ageMinutes, now);
    else {
      const seen = memory.ages.get(key);
      ageMinutes = seen ? seen.minutes + (now - seen.seenAt) / 60000 : null;
      sortMinutes = seen ? seen.minutes : null;
    }
    reads.push({
      el,
      card,
      border: mount.border,
      reasonAfter: mount.reasonAfter,
      ageMinutes,
      sortMinutes,
    });
  }
  stats.cards = reads.length;
  if (!reads.length) {
    stats.unrecognized = list.children.length > 0;
    return stats;
  }
  const dark = adapter.theme().dark;
  if (!list.classList.contains("sh-container"))
    list.classList.add("sh-container");
  if (list.classList.contains("sh-dark") !== dark)
    list.classList.toggle("sh-dark", dark);

  const site = siteText(adapter);
  for (const r of reads) {
    const { level, reason, badge } = classify(r.card, index, tones, site);
    const key = reason && badge ? chipKey(reason, badge) : null;
    const fresh = level === "none" && isFresh(r.ageMinutes, freshMinutes);
    if (level !== "none") stats[level]++;
    else if (fresh) stats.fresh++;
    const want: Rendered = { level, reason, key, fresh, dark };
    const had = memory.rendered.get(r.el);
    if (had && had.dark === dark && intact(r, had)) {
      if (had.level === level && had.fresh === fresh) {
        if (had.key === key) continue;
        const pill = r.border.querySelector(".sh-reason");
        if (pill && reason && badge && level !== "none") {
          setPill(pill, { level, reason, badge }, dark); // same pill, new content
          memory.rendered.set(r.el, want);
          continue;
        }
      }
    }
    clear(r);
    if (level !== "none") r.el.classList.add(DIM_CLASS[level]);
    else if (fresh) r.border.classList.add("sh-fresh");
    if (reason && badge && level !== "none")
      addPill(r, level, reason, badge, dark);
    memory.rendered.set(r.el, want);
  }

  if (!marks) adapter.resetOrder?.(list);
  else if (adapter.reorder)
    adapter.reorder(
      list,
      sortCards(reads.map((r) => ({ ageMinutes: r.sortMinutes }))).flatMap(
        (i) => reads[i]?.el ?? [],
      ),
    );
  return stats;
}

/** Remove everything `decorate` added anywhere in the document, then restore the page's own order. */
export function undecorate(adapter: SiteAdapter, doc: Document): void {
  for (const pill of doc.querySelectorAll(".sh-reason")) removePill(pill);
  for (const el of doc.querySelectorAll(".sh-dim-strong, .sh-dim-light"))
    el.classList.remove(DIM_CLASS.strong, DIM_CLASS.light);
  for (const el of doc.querySelectorAll(".sh-fresh"))
    el.classList.remove("sh-fresh");
  for (const list of doc.querySelectorAll(".sh-container")) {
    adapter.resetOrder?.(list);
    list.classList.remove("sh-container", "sh-dark");
  }
}
