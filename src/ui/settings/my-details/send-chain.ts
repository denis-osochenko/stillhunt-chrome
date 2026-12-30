/** Sends one after another, and all at once when the page goes away (my-details LLD §8.2). */
import type { Answer } from "./answers";

export interface Send {
  /** The call to the worker as it is now, or null when there is nothing to send. */
  call: () => Promise<Answer> | null;
  /** The same call as far as it can be told before the earlier answers. */
  early: () => Promise<Answer>;
  done: (answer: Answer | null) => void;
}

/** `idle` runs after the last send. */
export function createSendChain(idle: () => void) {
  let chain = Promise.resolve();
  let running = 0;
  const waiting = new Map<Send, Promise<Answer> | null>();

  return {
    get busy(): boolean {
      return running > 0;
    },
    add(send: Send): void {
      running++;
      waiting.set(send, null);
      chain = chain
        .then(async () => {
          const sent = waiting.get(send) ?? null;
          waiting.delete(send);
          send.done(await (sent ?? send.call()));
        })
        .finally(() => {
          running--;
          if (running === 0) idle();
        });
    },
    /** The page may not live to see the answers: the worker gets everything now, in order. */
    flush(): void {
      for (const [send, sent] of waiting)
        if (sent === null) waiting.set(send, send.early());
    },
  };
}
