/** my-details PRD §5.2: the outcome of the last copy from the popup's band, shown for 2 seconds. */
import type { Detail } from "@/tracker/details";

export const COPY_OUTCOME_MS = 2_000;

export interface CopyOutcome {
  name: string;
  ok: boolean;
}

/** The words of an outcome: the band's heading row and the popup's live region both show them. */
export const copyWords = (o: CopyOutcome): string =>
  o.ok ? `${o.name} copied` : `Couldn't copy ${o.name}`;

export function createCopyOutcome() {
  let outcome = $state<CopyOutcome | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Only the latest click may show: an earlier write that settles last is dropped.
  let latest = 0;

  function show(o: CopyOutcome): void {
    outcome = o;
    clearTimeout(timer);
    timer = setTimeout(() => {
      outcome = null;
    }, COPY_OUTCOME_MS);
  }

  return {
    get outcome(): CopyOutcome | null {
      return outcome;
    },
    /** Writes the value on a click; the clipboard is looked up at that moment (PRD §13.3). */
    async copy(d: Detail): Promise<void> {
      const seq = ++latest;
      let ok = true;
      try {
        await navigator.clipboard.writeText(d.value);
      } catch {
        ok = false;
      }
      if (seq === latest) show({ name: d.name, ok });
    },
    stop(): void {
      clearTimeout(timer);
    },
  };
}
