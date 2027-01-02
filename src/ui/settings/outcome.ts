import { describeError, notSavedYet } from "@/ui/shared/error-text";
import type { WriteOutcome } from "@/service/contract/outcomes";

/**
 * The message to show for a write's outcome, or null when it was saved.
 * Conflict outcomes are not assumed to carry the current value, only a message.
 */
export function describeOutcome(o: WriteOutcome): string | null {
  if (o.status === "done") return null;
  if (o.status === "failed")
    return `Could not save: ${describeError(o.error).message}`;
  return notSavedYet(o.error);
}
