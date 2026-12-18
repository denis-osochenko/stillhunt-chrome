import type { Step } from "./controller.svelte";

export const TOTAL_STEPS = 3;

/**
 * Which of the three progress segments a controller step belongs to: 1 sign in, 2 pick a tracker, 3 done.
 * The error step counts as the step it returns to (`backTo`).
 */
export function progressStep(step: Step, backTo?: Step): 1 | 2 | 3 {
  if (step === "error" && backTo !== undefined) return progressStep(backTo);
  if (step === "signIn") return 1;
  if (step === "done") return 3;
  return 2;
}
