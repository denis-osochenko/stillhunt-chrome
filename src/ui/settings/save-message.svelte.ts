/** The line of a Settings section about its last save. "Not saved yet" goes once nothing waits any more. */
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { describeError } from "@/ui/shared/error-text";
import { describeOutcome } from "./outcome";

export function createSaveMessage(snapshot: () => TrackerSnapshot) {
  let text = $state("");
  let waits = false;
  /** The last copy of the tracker had changes that wait: the one before the save does not say that it is over. */
  let listed = false;
  $effect.pre(() => {
    const now = snapshot().pendingWrites > 0;
    if (listed && !now && waits) {
      waits = false;
      text = "";
    }
    listed = now;
  });
  const set = (next: string, waiting = false): void => {
    text = next;
    waits = waiting;
  };

  return {
    get text() {
      return text;
    },
    clear: () => set(""),
    outcome: (o: WriteOutcome) =>
      set(describeOutcome(o) ?? "", o.status === "queued"),
    error: (e: unknown) => set(describeError(e).message),
  };
}
