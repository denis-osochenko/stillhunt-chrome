export const JOB_FLAGS = ["viewed", "saved", "applied"] as const;
export type JobFlag = (typeof JOB_FLAGS)[number];

export interface JobCard {
  company: string;
  title: string;
  jobId?: string;
  url?: string;
  postedMinutesAgo: number | null;
  flags: JobFlag[];
}

/** Every state a results page can report; validators and stored-value checks use this list. */
export const PAGE_HEALTH_STATES = [
  "ok",
  "layout-changed",
  "unsupported-language",
] as const;
export type PageHealth = (typeof PAGE_HEALTH_STATES)[number];

/** A site's open date filter and the choices the extension adds to it. */
export interface DateMenu {
  /** Every row in the dropdown, top to bottom. */
  options: { label: string; row: Element }[];
  /** The added choices, in display order; `url` is the search each one opens. */
  choices: { label: string; url: string }[];
  /** The row the added choices go before; null = at the end. */
  before: Element | null;
}

export interface SiteAdapter {
  id: string;
  name: string;
  /** Display text per flag the site shows on its cards. */
  flagLabels?: Partial<Record<JobFlag, string>>;
  findResultsList(root: ParentNode): Element | null;
  findCards(root: ParentNode): Element[];
  /** null = not recognized, left alone. */
  readCard(card: Element): JobCard | null;
  canonicalUrl(url: string): string | null;
  /** False when the page is in a language the card reader does not understand. */
  languageSupported(doc: Document): boolean;
  /** How many list children look like job cards, whether or not they can be read. */
  countCardCandidates(list: Element): number;
  mountPoints(
    card: Element,
    list: Element,
  ): { reasonAfter: Element; border: Element } | null;
  /** `cards` are card elements already in the desired display order. */
  reorder?(list: Element, cards: Element[]): void;
  /** Undo `reorder`: restore the page's own order. */
  resetOrder?(list: Element): void;
  /** The date filter if it is open on the page at `href`, else null. */
  dateMenu?(doc: Document, href: string): DateMenu | null;
  theme(): { dark: boolean; font: string; secondaryText: string };
}
