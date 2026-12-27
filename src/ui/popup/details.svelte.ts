/** The popup's My details band: what it holds and the outcome of the last copy (my-details HLD §1). */
import type { Detail } from "@/tracker/details";
import type { View } from "./controller.svelte";

const OUTCOME_MS = 2000;

export interface CopyOutcome {
  name: string;
  copied: boolean;
  /** The words around the name; the band cuts the name alone. */
  before: string;
  after: string;
  text: string;
}

export function createDetailsBand(deps: {
  view: () => View;
  /** Undefined until the tab has been read. */
  details: () => Detail[] | undefined;
  copyText: (text: string) => Promise<void>;
}) {
  let outcome = $state<CopyOutcome | null>(null);
  let latest = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const content = $derived.by(() => {
    const view = deps.view();
    const details = deps.details();
    if (view === "loading" || view === "setup" || details === undefined)
      return null;
    const filled = details.filter((d) => d.value !== "");
    const editable = view === "form" || view === "added";
    return editable || filled.length > 0 ? { filled, editable } : null;
  });

  async function copy({ name, value }: Detail): Promise<void> {
    const mine = ++latest;
    // The same words again are announced only when they were gone in between.
    outcome = null;
    let copied = true;
    try {
      // Called before the first await: the clipboard needs the click.
      await deps.copyText(value);
    } catch {
      copied = false;
    }
    // Copies may overlap; only the last click is told.
    if (mine !== latest) return;
    clearTimeout(timer);
    const [before, after] = copied ? ["", " copied"] : ["Couldn't copy ", ""];
    outcome = { name, copied, before, after, text: before + name + after };
    timer = setTimeout(() => (outcome = null), OUTCOME_MS);
  }

  return {
    /** Null when there is no band. */
    get content() {
      return content;
    },
    get outcome() {
      return outcome;
    },
    copy,
    destroy: () => {
      latest++;
      clearTimeout(timer);
    },
  };
}

export type DetailsBandController = ReturnType<typeof createDetailsBand>;
