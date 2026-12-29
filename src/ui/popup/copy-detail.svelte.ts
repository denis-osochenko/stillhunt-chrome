/** my-details HLD §6: copying a detail, and the outcome the band shows for a moment. */
import type { Detail } from "@/tracker/details";

const SHOWN_MS = 2000;

export interface CopyOutcome {
  name: string;
  ok: boolean;
  text: string;
}

export function createDetailCopy(copy: (text: string) => Promise<void>) {
  let outcome = $state<CopyOutcome | null>(null);
  let latest = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  return {
    get outcome() {
      return outcome;
    },
    /** Calls `copy` within the click itself, which the clipboard asks for. */
    async copy({ name, value }: Detail): Promise<void> {
      const mine = ++latest;
      let ok = true;
      try {
        await copy(value);
      } catch {
        ok = false;
      }
      if (mine !== latest) return;
      clearTimeout(timer);
      outcome = {
        name,
        ok,
        text: ok ? `${name} copied` : `Couldn't copy ${name}`,
      };
      timer = setTimeout(() => (outcome = null), SHOWN_MS);
    },
    destroy(): void {
      latest++;
      clearTimeout(timer);
    },
  };
}
