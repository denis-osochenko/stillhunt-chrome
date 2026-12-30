/** Sends changes to the worker at once and takes the answers in the same order (my-details LLD §8.2). */
import type { Services } from "@/ui/shared/services";
import { givenName, type DetailEdit } from "@/tracker/details";
import { ask, askUndo, type Answer } from "./answers";

export interface Sender {
  /** Some answers are still to come. */
  readonly busy: boolean;
  /** Tells the worker which change gives the row its name, unless that one is known to be written. */
  change(
    row: number,
    id: string,
    change: DetailEdit,
    done: (answer: Answer) => void,
  ): void;
  /** The change with this id was refused, and its row has another name now. */
  forget(id: string): void;
  /** Undoes the removal that was sent with this id. */
  undo(id: string, done: (answer: Answer) => void): void;
}

/** `tracker`: the one on the page. `lost` runs when an answer never came, `idle` after the last answer. */
export function createSender(
  rpc: Services["rpc"],
  tracker: string,
  on: { lost: () => void; idle: () => void },
): Sender {
  let line = Promise.resolve();
  let waiting = 0;
  /** Per row, the change that names it, until it is written or refused. One that waits in the worker can still be refused, and the page hears of that only later. */
  const naming = new Map<number, { id: string }>();

  function take(answer: Promise<Answer>, done: (answer: Answer) => void): void {
    waiting++;
    line = line
      .then(async () => {
        const a = await answer;
        if (a.status === "lost") on.lost();
        done(a);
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
    change(row, id, change, done) {
      const giver = naming.get(row);
      const own = { id };
      if (givenName(change) !== null) naming.set(row, own);
      const after = giver === undefined ? {} : { after: giver.id };
      take(ask(rpc, { id, tracker, ...after, change }), (answer) => {
        const ended = answer.status === "done" || answer.status === "failed";
        if (ended && naming.get(row) === own) naming.delete(row);
        done(answer);
      });
    },
    forget(id) {
      for (const [row, giver] of naming)
        if (giver.id === id) naming.delete(row);
    },
    undo: (id, done) => take(askUndo(rpc, id), done),
  };
}
