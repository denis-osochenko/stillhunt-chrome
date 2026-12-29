/** What the My details section says (my-details PRD §6). */
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { DetailOp } from "@/tracker/details";
import { describeOutcome } from "@/ui/settings/sections/outcome";
import { describeError } from "@/ui/shared/error-text";

/** These name the detail themselves; "Could not save" in front would only repeat it. */
const OWN_WORDS: ReadonlySet<string> = new Set([
  "RowNotFound",
  "Duplicate",
  "Conflict",
]);

/** Why a change is not saved, or not yet. */
export function explain(out: WriteOutcome): string {
  return out.status === "failed" && OWN_WORDS.has(out.error.code)
    ? describeError(out.error).message
    : (describeOutcome(out) ?? "");
}

export function doneText(op: DetailOp): string {
  switch (op.type) {
    case "removeDetail":
      return `${op.name} removed.`;
    case "restoreDetail":
      return `${op.row.name} restored.`;
    case "renameDetail":
      return `${op.to} saved.`;
    default:
      return `${op.name} saved.`;
  }
}

/** Shown from the click until the answer. */
export const removingText = (name: string): string => `Removing ${name}…`;

export const tooLong = (max: number): string =>
  `Too long: ${max} characters at most.`;

/** An error thrown by a call, as the outcome of the change. */
export function asFailure(e: unknown): WriteOutcome {
  const { code, message } = (e ?? {}) as { code?: never; message?: unknown };
  return {
    status: "failed",
    error: {
      code: code ?? "Unknown",
      message: typeof message === "string" ? message : "",
    },
  };
}
