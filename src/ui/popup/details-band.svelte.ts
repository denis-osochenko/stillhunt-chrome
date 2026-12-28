/** The My details band of the popup: what it shows and the copying (my-details HLD §8, LLD §7). */
import { tick } from "svelte";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { Detail } from "@/tracker/details";
import { canWrite } from "@/ui/shared/can-write";
import { filledDetails } from "@/ui/shared/shown-details";
import type { View } from "./controller.svelte";

/** How long an outcome shows. */
export const OUTCOME_MS = 2000;

export type Band =
  | { kind: "hidden" }
  | { kind: "empty" }
  | { kind: "list"; details: Detail[]; edit: boolean };

/** What the band shows in each view of the popup (my-details PRD §5.3). */
export function bandOf(view: View, snapshot: TrackerSnapshot | null): Band {
  if (view === "loading" || view === "setup") return { kind: "hidden" };
  const edit = (view === "form" || view === "added") && canWrite(snapshot);
  const details = filledDetails(snapshot);
  if (details.length > 0) return { kind: "list", details, edit };
  return { kind: edit ? "empty" : "hidden" };
}

export interface CopyOutcome {
  name: string;
  ok: boolean;
}

export const outcomeText = (o: CopyOutcome): string =>
  o.ok ? `${o.name} copied` : `Couldn't copy ${o.name}`;

/** Copies details and holds one outcome at a time, for two seconds. */
export function createCopying(copy: (text: string) => Promise<void>) {
  let outcome = $state.raw<CopyOutcome | null>(null);
  let announcement = $state("");
  let latest = 0; // the copy whose outcome counts
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function settle(n: number, name: string, ok: boolean): Promise<void> {
    if (n !== latest) return; // a slow answer never replaces a newer one
    outcome = { name, ok };
    clearTimeout(timer);
    timer = setTimeout(() => {
      outcome = null;
      announcement = "";
    }, OUTCOME_MS);
    // The region was emptied first: the same text twice is then read out twice.
    await tick();
    if (n === latest && outcome !== null) announcement = outcomeText(outcome);
  }

  return {
    get outcome() {
      return outcome;
    },
    /** What the popup's live region reads out; "" when there is nothing. */
    get announcement() {
      return announcement;
    },
    copy({ name, value }: Detail): void {
      let done: Promise<void>;
      try {
        done = copy(value); // before anything else: it needs the click
      } catch {
        done = Promise.reject(new Error("No clipboard"));
      }
      const n = ++latest;
      announcement = "";
      done.then(
        () => settle(n, name, true),
        () => settle(n, name, false),
      );
    },
    destroy(): void {
      latest++;
      clearTimeout(timer);
    },
  };
}
