/** Refused changes, each shown once (my-details HLD D8): as the answer to the change, or from `sh:failed` when nobody heard that. */
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { FailedWrite, TrackerSnapshot } from "@/service/contract/snapshot";
import { describeError } from "@/ui/shared/error-text";

const textOf = ({ error, key }: FailedWrite): string =>
  error.code === "RowNotFound"
    ? error.message
    : `Could not save ${key}: ${describeError(error).message}`;

/** `ack` tells the worker that these failures were shown. */
export function createFailures(ack: (ids: string[]) => void) {
  let shown: string[] = [];
  const show = (ids: string[]): void => {
    shown = [...shown, ...ids];
    ack(ids);
  };

  return {
    /** An answer: the change itself shows its failure. */
    hear(out: WriteOutcome): void {
      if (out.status === "failed" && out.id) show([out.id]);
    },
    /** What to say about the recorded failures, oldest first; null without new ones. */
    unheard(s: TrackerSnapshot): string | null {
      const fresh = (s.failed ?? []).filter(
        (f) => f.type === "detail" && !shown.includes(f.id),
      );
      if (fresh.length === 0) return null;
      show(fresh.map((f) => f.id));
      return [...new Set(fresh.map(textOf).reverse())].join(" ");
    },
  };
}
