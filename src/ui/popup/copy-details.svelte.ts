/** my-details PRD §5.2: a click writes a detail's value to the clipboard and says how that went. */
import type { Detail } from "@/tracker/details";

const SHOWN_MS = 2000;

export interface CopyOutcome {
  name: string;
  ok: boolean;
}

export function createCopier(copy: (text: string) => Promise<void>) {
  let outcome = $state<CopyOutcome | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let clicks = 0;
  /** The latest click whose outcome was shown. */
  let shown = 0;
  let destroyed = false;

  return {
    get outcome() {
      return outcome;
    },
    /** The outcome in words; "" at rest. */
    get text() {
      if (outcome === null) return "";
      return outcome.ok
        ? `${outcome.name} copied`
        : `Couldn't copy ${outcome.name}`;
    },
    /** Writes before its first await, so the call keeps the click's permission to write. */
    async copy(d: Detail): Promise<void> {
      const click = ++clicks;
      let ok = true;
      try {
        await copy(d.value);
      } catch {
        ok = false;
      }
      // An earlier click that finishes late must not replace a later one.
      if (destroyed || click < shown) return;
      shown = click;
      clearTimeout(timer);
      outcome = { name: d.name, ok };
      timer = setTimeout(() => (outcome = null), SHOWN_MS);
    },
    destroy(): void {
      destroyed = true;
      clearTimeout(timer);
    },
  };
}
