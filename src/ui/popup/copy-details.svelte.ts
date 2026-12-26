/** my-details HLD §5: copies one detail and holds the outcome while the popup shows it. */
import type { Detail } from "@/tracker/types";

export const OUTCOME_MS = 2000;

export type Copier = ReturnType<typeof createCopier>;

export function createCopier(copy: (text: string) => Promise<void>) {
  let outcome = $state<{ name: string; ok: boolean } | null>(null);
  let latest = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  return {
    /** The outcome on show; null at rest. */
    get outcome() {
      return outcome;
    },
    get message() {
      if (outcome === null) return "";
      return outcome.ok
        ? `${outcome.name} copied`
        : `Couldn't copy ${outcome.name}`;
    },
    async run({ name, value }: Detail): Promise<void> {
      const mine = ++latest;
      let ok = true;
      try {
        await copy(value);
      } catch {
        ok = false;
      }
      // A later click owns the band, whichever copy ends first.
      if (mine !== latest) return;
      outcome = { name, ok };
      clearTimeout(timer);
      timer = setTimeout(() => (outcome = null), OUTCOME_MS);
    },
    destroy() {
      latest++;
      clearTimeout(timer);
    },
  };
}
