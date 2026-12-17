import type { Step } from "./controller.svelte";

export const TOTAL_STEPS = 3;

/** Which of the three progress segments a controller step belongs to: 1 sign in, 2 pick a tracker, 3 done. */
export function progressStep(step: Step): 1 | 2 | 3 {
  if (step === "signIn") return 1;
  if (step === "done") return 3;
  return 2;
}
