/** What the worker answers to a change of the My details section, and what it means there (my-details LLD §8.2). */
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { DetailRequest } from "@/service/contract/tracker-rpc";
import {
  applyDetailChange,
  type Detail,
  type DetailChange,
  type DetailResult,
} from "@/tracker/details";
import { describeError } from "@/ui/shared/error-text";
import type { Services } from "@/ui/shared/services";
import { describeOutcome } from "../outcome";

/** An outcome of the worker, or a call that never reached it. */
export type Answer = WriteOutcome | { status: "lost"; message: string };

async function answered(call: Promise<WriteOutcome>): Promise<Answer> {
  try {
    return await call;
  } catch (e) {
    return { status: "lost", message: describeError(e).message };
  }
}

/** Sends a change; never throws. */
export const ask = (
  rpc: Services["rpc"],
  request: DetailRequest,
): Promise<Answer> => answered(rpc("tracker.changeDetail", request));

/** Undoes the removal that was sent with this id; never throws. */
export const askUndo = (rpc: Services["rpc"], id: string): Promise<Answer> =>
  answered(rpc("tracker.undoRemoval", { id }));

/** A change that was written, waits, or may have been written: the list after it, and what to say then. */
export interface Accepted {
  next: readonly Detail[];
  note: string | null;
  /** It is written later. */
  waits?: true;
}

/** Null for a refused change. `list` is the list before it. */
export function accepted(
  answer: Answer,
  change: DetailChange,
  list: readonly Detail[],
): Accepted | null {
  if (answer.status === "done")
    return { next: (answer.result as DetailResult).details, note: null };
  if (answer.status === "queued")
    return {
      next: applyDetailChange(list, change),
      note: describeOutcome(answer),
      waits: true,
    };
  // The worker stopped with it. It is most likely stored; the next list tells.
  if (answer.status === "lost")
    return { next: applyDetailChange(list, change), note: answer.message };
  return null;
}

/** What a refused change says in the status line. */
export function refusal(answer: Answer): string {
  if (answer.status === "lost") return answer.message;
  if (answer.status === "failed" && answer.error.code === "RowNotFound")
    return describeError(answer.error).message;
  return describeOutcome(answer) ?? "";
}
