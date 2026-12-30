/** What the worker answers to a change of the My details section, and what it means there (my-details LLD §8.2). */
import type { WriteOutcome } from "@/service/contract/outcomes";
import {
  applyDetailChange,
  type Detail,
  type DetailChange,
  type DetailResult,
  type RemovedDetail,
} from "@/tracker/details";
import { describeError } from "@/ui/shared/error-text";
import type { Services } from "@/ui/shared/services";
import { describeOutcome } from "../outcome";

/** An outcome of the worker, or a call that never reached it. */
export type Answer = WriteOutcome | { status: "lost"; message: string };

/** Sends a change; never throws. */
export async function ask(
  rpc: Services["rpc"],
  change: DetailChange,
): Promise<Answer> {
  try {
    return await rpc("tracker.changeDetail", change);
  } catch (e) {
    return { status: "lost", message: describeError(e).message };
  }
}

/** A change that was written or waits: the list after it, and what to say when it waits. */
export interface Accepted {
  next: readonly Detail[];
  note: string | null;
  removed?: RemovedDetail;
  entry?: string; // the queue entry of a change that waits
}

/** Null for a change that was neither written nor queued. `list` is the list before it. */
export function accepted(
  answer: Answer,
  change: DetailChange,
  list: readonly Detail[],
): Accepted | null {
  if (answer.status === "done") {
    const { details, removed } = answer.result as DetailResult;
    return { next: details, note: null, ...(removed ? { removed } : {}) };
  }
  if (answer.status === "queued")
    return {
      next: applyDetailChange(list, change),
      note: describeOutcome(answer),
      entry: answer.id,
    };
  return null;
}

/** What a refused change says in the status line. */
export function refusal(answer: Answer): string {
  if (answer.status === "lost") return answer.message;
  if (answer.status === "failed" && answer.error.code === "RowNotFound")
    return describeError(answer.error).message;
  return describeOutcome(answer) ?? "";
}
