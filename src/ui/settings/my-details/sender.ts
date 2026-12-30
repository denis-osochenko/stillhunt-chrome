/** Sends changes to the worker at once and takes the answers in the same order (my-details LLD §8.2). */
import type { Services } from "@/ui/shared/services";
import { givenName, type DetailEdit } from "@/tracker/details";
import { ask, askUndo, type Answer } from "./answers";

/** A sent change that gives its row a name; later changes of the row address that name. */
export interface Naming {
  id: string;
  refused: boolean;
}

export interface Sender {
  /** Some answers are still to come. */
  readonly busy: boolean;
  /** `done` gets the change on its way that named the row, if there was one. */
  change(
    row: number,
    id: string,
    change: DetailEdit,
    done: (answer: Answer, on: Naming | undefined) => void,
  ): void;
  /** Undoes the removal that was sent with this id. */
  undo(id: string, done: (answer: Answer) => void): void;
}

/** `tracker`: the one on the page. `idle` runs after the last answer. */
export function createSender(
  rpc: Services["rpc"],
  tracker: string,
  idle: () => void,
): Sender {
  let line = Promise.resolve();
  let waiting = 0;
  const naming = new Map<number, Naming>();

  function take(answer: Promise<Answer>, done: (answer: Answer) => void): void {
    waiting++;
    line = line
      .then(async () => done(await answer))
      .finally(() => {
        waiting--;
        if (waiting === 0) idle();
      });
  }

  return {
    get busy() {
      return waiting > 0;
    },
    change(row, id, change, done) {
      const on = naming.get(row);
      const own: Naming = { id, refused: false };
      if (givenName(change) !== null) naming.set(row, own);
      const after = on === undefined ? {} : { after: on.id };
      take(ask(rpc, { id, tracker, ...after, change }), (answer) => {
        own.refused = answer.status === "failed" || answer.status === "lost";
        if (naming.get(row) === own) naming.delete(row);
        done(answer, on);
      });
    },
    undo: (id, done) => take(askUndo(rpc, id), done),
  };
}
