/** My details (name and value pairs kept in the tracker): the reading rules, the name rules and what a change does to the list. Pure. */
import { fold } from "./keys";
import type { Cell } from "./parse";

export const DETAILS_TITLE = "My details";
export const DETAILS_HEADER = ["Name", "Value"] as const;
export const PREDEFINED_DETAILS = [
  "Full name",
  "Email",
  "Phone",
  "LinkedIn",
  "GitHub",
  "Website",
] as const;
/** The longest name and value the extension writes. */
export const DETAIL_LIMITS = { name: 40, value: 500 } as const;

export interface Detail {
  name: string;
  value: string;
}

/**
 * What a removal took out of the storage, so Undo can put it back as it was.
 * `cells` is the backend's own copy of the whole row, extra columns included.
 */
export interface RemovedDetail {
  /** 0-based row of the tab, header = 0. */
  index: number;
  /** Name cell of the row above it ("" when blank or the header). */
  after: string;
  cells: object[];
  /** Other rows of the same name that stayed behind (ignored until now). */
  twins?: number;
}

/** How changes to one row depend on each other, and what the worker knows of an earlier try. */
export interface ChangeLink {
  /** On a change that gives a row its name: what later changes of that row cite. */
  ref?: string;
  /** The `ref` of the unconfirmed change that gave the addressed row its name; refused with it. */
  needs?: string;
  /** Set by the worker: an earlier try lost its reply, so the storage may have this change. */
  retried?: boolean;
}

/** One change to the details. A row is addressed by its name. */
export type DetailChange = ChangeLink & DetailAction;

type DetailAction =
  | { kind: "rename"; name: string; to: string }
  | { kind: "value"; name: string; value: string }
  | { kind: "add"; detail: Detail }
  | {
      kind: "remove";
      name: string;
      /** The value the removed row showed. */
      value?: string;
    }
  | {
      kind: "restore";
      detail: Detail;
      /** Name of the row it stood below; "" for the first. */
      after: string;
      index?: number;
      cells?: object[];
      /** Its place in the list, for showing the change before the next read. */
      position: number;
      twins?: number;
      /** The queued removal being undone: the worker fills in the row it took out. */
      removal?: string;
    };

const text = (c: Cell | undefined): string => String(c ?? "").trim();

export const sameName = (a: string, b: string): boolean => fold(a) === fold(b);

/** The name a change gives a row; null when it gives none. */
export function givenName(c: DetailChange): string | null {
  if (c.kind === "rename") return c.to;
  return c.kind === "add" || c.kind === "restore" ? c.detail.name : null;
}

/** The name a change finds its row by; null for one that brings a row. */
export const addressedName = (c: DetailChange): string | null =>
  c.kind === "add" || c.kind === "restore" ? null : c.name;

export const isBlankTab = (table: Cell[][] | undefined): boolean =>
  (table ?? []).every((row) => row.every((c) => text(c) === ""));

/**
 * The details of a tab: row 1 is the header, a row without a name is ignored,
 * and of two rows with one name the first counts. Null for a missing or
 * completely blank tab.
 */
export function parseDetails(table: Cell[][] | undefined): Detail[] | null {
  if (table === undefined || isBlankTab(table)) return null;
  const seen = new Set<string>();
  const out: Detail[] = [];
  for (const row of table.slice(1)) {
    const name = text(row[0]);
    const key = fold(name);
    if (key === "" || seen.has(key)) continue;
    seen.add(key);
    out.push({ name, value: text(row[1]) });
  }
  return out;
}

export const predefinedDetails = (): Detail[] =>
  PREDEFINED_DETAILS.map((name) => ({ name, value: "" }));

/** A new tab: the header and the predefined names without values. */
export const detailsTable = (): string[][] => [
  [...DETAILS_HEADER],
  ...predefinedDetails().map((d) => [d.name, d.value]),
];

export const missingNameError = "Give this detail a name.";
export const takenNameError = (name: string): string =>
  `“${name}” is already in the list.`;
export const goneError = (name: string): string =>
  `“${name}” is no longer in your sheet.`;

/** Why `name` cannot be given to a detail beside `others`; null when it can. */
export function nameError(
  name: string,
  others: readonly string[],
): string | null {
  if (fold(name) === "") return missingNameError;
  const taken = others.find((o) => sameName(o, name));
  return taken === undefined ? null : takenNameError(taken);
}

/**
 * The list with one change applied. Applying a change the list already shows
 * does nothing, so a change may be laid over a copy that has it.
 */
export function applyDetailChange(
  list: readonly Detail[],
  change: DetailChange,
): Detail[] {
  const at = (name: string) => list.findIndex((d) => sameName(d.name, name));
  const out = list.map((d) => ({ ...d }));
  switch (change.kind) {
    case "rename": {
      const found = out[at(change.name)];
      const clash = !sameName(change.name, change.to) && at(change.to) >= 0;
      if (found !== undefined && !clash) found.name = change.to;
      return out;
    }
    case "value": {
      const found = out[at(change.name)];
      if (found !== undefined) found.value = change.value;
      return out;
    }
    case "add":
      if (at(change.detail.name) < 0) out.push({ ...change.detail });
      return out;
    case "remove": {
      const i = at(change.name);
      if (i >= 0) out.splice(i, 1);
      return out;
    }
    case "restore":
      if (at(change.detail.name) < 0)
        out.splice(change.position, 0, { ...change.detail });
      return out;
  }
}

/** What the pages show: the last read (the predefined names while the tab is missing) under the changes not read back yet. */
export function shownDetails(
  read: readonly Detail[] | null | undefined,
  changes: readonly DetailChange[] = [],
): Detail[] {
  return changes.reduce<Detail[]>(
    applyDetailChange,
    read?.map((d) => ({ ...d })) ?? predefinedDetails(),
  );
}
