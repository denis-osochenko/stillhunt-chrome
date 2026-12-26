/** My details (PRD §5): what the popup's band shows, and the outcome of the last copy. */
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { shownDetails, type Detail } from "@/tracker/details";
import { canWrite } from "@/ui/shared/can-write";

/** How long a copy's outcome stays up (PRD §5.2). */
export const OUTCOME_MS = 2000;

export type BandModel =
  /** One copy button per detail; `editable` adds the Edit button. */
  | { kind: "copy"; details: Detail[]; editable: boolean }
  /** Nothing filled in yet: the invitation and Add. */
  | { kind: "empty" };

/** PRD §5.3; null = no band. */
export function bandModel(s: TrackerSnapshot | null): BandModel | null {
  if (s === null || s.backend === null) return null;
  const details = shownDetails(
    s.details,
    s.pendingDetails?.map((p) => p.change),
  ).filter((d) => d.value !== "");
  const editable = s.error?.code !== "AuthExpired" && canWrite(s);
  if (details.length > 0) return { kind: "copy", details, editable };
  return editable ? { kind: "empty" } : null;
}

export interface CopyOutcome {
  name: string;
  ok: boolean;
}

export const outcomeText = (o: CopyOutcome | null): string =>
  o === null ? "" : o.ok ? `${o.name} copied` : `Couldn't copy ${o.name}`;

/** Copies on a click and holds the outcome; a later copy replaces it and restarts the time. */
export function createCopier(copy: (text: string) => Promise<void>) {
  let outcome = $state<CopyOutcome | null>(null);
  let run = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function end() {
    clearTimeout(timer);
    outcome = null; // a repeat of the same outcome is announced again
  }

  return {
    get outcome() {
      return outcome;
    },
    copy(detail: Detail): void {
      const mine = ++run;
      end();
      const settle = (ok: boolean) => {
        if (mine !== run) return;
        outcome = { name: detail.name, ok };
        timer = setTimeout(end, OUTCOME_MS);
      };
      // The write starts inside the click, which the clipboard asks for.
      new Promise<void>((resolve) => resolve(copy(detail.value))).then(
        () => settle(true),
        () => settle(false),
      );
    },
    destroy(): void {
      run++;
      clearTimeout(timer);
    },
  };
}
