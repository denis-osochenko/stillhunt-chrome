/** my-details HLD §6: copying a detail and the outcome shown for it. */
import type { Detail } from "@/tracker/details";

export const OUTCOME_MS = 2000;

export interface CopyOutcome {
  name: string;
  ok: boolean;
}

export const outcomeText = ({ name, ok }: CopyOutcome): string =>
  ok ? `${name} copied` : `Couldn't copy ${name}`;

export function createDetailCopy(copy: (text: string) => Promise<void>) {
  let outcome = $state<CopyOutcome | null>(null);
  // Counts the clicks: only the latest one may show its outcome.
  let latest = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  return {
    get outcome() {
      return outcome;
    },
    /** Copies the value as stored; `copy` is called before the first await, while the click still counts. */
    async run(d: Detail): Promise<void> {
      const mine = ++latest;
      let ok = true;
      try {
        await copy(d.value);
      } catch {
        ok = false;
      }
      if (mine !== latest) return;
      clearTimeout(timer);
      outcome = { name: d.name, ok };
      timer = setTimeout(() => (outcome = null), OUTCOME_MS);
    },
    destroy(): void {
      latest++;
      clearTimeout(timer);
    },
  };
}
