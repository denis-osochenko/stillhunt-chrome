/** my-details HLD §6: what the popup's band shows, and copying from it. */
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { Detail } from "@/tracker/details";
import { canWrite } from "@/ui/shared/can-write";
import { shownDetails } from "@/ui/shared/details";

export interface DetailsBand {
  /** The details with a value, in sheet order. */
  details: Detail[];
  /** Shows Edit, or Add when there is nothing to copy. */
  editable: boolean;
}

/** Null hides the band: no tracker, or nothing to copy and no way to change that. */
export function detailsBand(
  snapshot: TrackerSnapshot | null,
): DetailsBand | null {
  if (snapshot === null || snapshot.backend === null) return null;
  const details = shownDetails(snapshot).filter((d) => d.value !== "");
  const editable = canWrite(snapshot) && snapshot.error?.code !== "AuthExpired";
  return details.length > 0 || editable ? { details, editable } : null;
}

/** How long the outcome of a copy shows. */
export const OUTCOME_MS = 2000;

export interface CopyOutcome {
  name: string;
  ok: boolean;
}

export const outcomeText = (o: CopyOutcome): string =>
  o.ok ? `${o.name} copied` : `Couldn't copy ${o.name}`;

/** One outcome at a time: a new copy replaces it and restarts the 2 seconds. */
export function createCopier(copy: (text: string) => Promise<void>) {
  let outcome = $state<CopyOutcome | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let latest = 0;

  async function run({ name, value }: Detail): Promise<void> {
    const mine = ++latest;
    let ok = true;
    try {
      await copy(value);
    } catch {
      ok = false;
    }
    if (mine !== latest) return; // a later copy, or the popup closed
    clearTimeout(timer);
    outcome = { name, ok };
    timer = setTimeout(() => (outcome = null), OUTCOME_MS);
  }

  return {
    get outcome() {
      return outcome;
    },
    run,
    destroy: () => {
      latest++;
      clearTimeout(timer);
    },
  };
}
