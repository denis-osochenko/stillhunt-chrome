/** Sends changes to the worker at once and takes the answers in the same order (my-details LLD §8.2). */
import type { Services } from "@/ui/shared/services";
import type { DetailEdit } from "@/tracker/details";
import { ask, askUndo, type Answer } from "./answers";

export interface Sender {
  /** Some answers are still to come. */
  readonly busy: boolean;
  /** `id` is made by the caller, who can then find the change in a copy of the tracker. */
  change(id: string, change: DetailEdit, done: (answer: Answer) => void): void;
  /** Undoes the removal that was sent with this id. */
  undo(id: string, done: (answer: Answer) => void): void;
}

/** `tracker`: the one on the page. `lost` runs when an answer never came, `idle` after the last answer. */
export function createSender(
  rpc: Services["rpc"],
  tracker: string,
  on: { lost: (id: string) => void; idle: () => void },
): Sender {
  let line = Promise.resolve();
  let waiting = 0;

  function take(
    id: string,
    answer: Promise<Answer>,
    done: (answer: Answer) => void,
  ): void {
    waiting++;
    line = line
      .then(async () => {
        const a = await answer;
        done(a);
        if (a.status === "lost") on.lost(id);
      })
      .finally(() => {
        waiting--;
        if (waiting === 0) on.idle();
      });
  }

  return {
    get busy() {
      return waiting > 0;
    },
    change: (id, change, done) =>
      take(id, ask(rpc, { id, tracker, change }), done),
    undo: (id, done) => take(id, askUndo(rpc, id), done),
  };
}
