/** my-details HLD §5: the rules of the popup's My details band: what it shows in each popup state, and the outcome of a copy. */
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import {
  detailsOrDefault,
  filledDetails,
  type Detail,
} from "@/tracker/details";
import { canWrite } from "@/ui/shared/can-write";

/** `copy`: the buttons alone. `edit`: the buttons and Edit. `empty`: the one row that offers Add. */
export type BandMode = "hidden" | "copy" | "edit" | "empty";

/** How long the outcome of a copy stays in the heading row. */
export const OUTCOME_MS = 2000;

/** The details the band offers: those with a value, in sheet order. */
export const bandDetails = (s: TrackerSnapshot | null): Detail[] =>
  s === null || s.backend === null
    ? []
    : filledDetails(detailsOrDefault(s.details));

/** What the band shows for a snapshot (my-details HLD §5.1). A tracker that cannot be written now offers no way into Settings. */
export function bandMode(s: TrackerSnapshot | null): BandMode {
  if (s === null || s.backend === null) return "hidden";
  const some = bandDetails(s).length > 0;
  if (s.error?.code === "AuthExpired" || !canWrite(s))
    return some ? "copy" : "hidden";
  return some ? "edit" : "empty";
}

export interface CopyOutcome {
  name: string;
  ok: boolean;
}

export const outcomeText = (o: CopyOutcome | null): string =>
  o === null ? "" : o.ok ? `${o.name} copied` : `Couldn't copy ${o.name}`;

export function createDetailsBand(deps: {
  snapshot: () => TrackerSnapshot | null;
  copy: (text: string) => Promise<boolean>;
}) {
  let outcome = $state<CopyOutcome | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  // The latest click answers for the band, whatever order the writes settle in.
  let turn = 0;
  const mode = $derived(bandMode(deps.snapshot()));
  const details = $derived(bandDetails(deps.snapshot()));

  async function copy(detail: Detail): Promise<void> {
    const mine = ++turn;
    const ok = await deps.copy(detail.value).catch(() => false);
    if (mine !== turn) return;
    clearTimeout(timer);
    outcome = { name: detail.name, ok };
    timer = setTimeout(() => {
      outcome = null;
    }, OUTCOME_MS);
  }

  return {
    get mode() {
      return mode;
    },
    get details() {
      return details;
    },
    /** The outcome of the last copy while it shows; null at rest. */
    get outcome() {
      return outcome;
    },
    /** The outcome in words; empty at rest. */
    get text() {
      return outcomeText(outcome);
    },
    copy,
    destroy: () => {
      turn++;
      clearTimeout(timer);
    },
  };
}

export type DetailsBandCtl = ReturnType<typeof createDetailsBand>;
