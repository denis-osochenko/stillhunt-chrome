import { describe, expect, it, vi } from "vitest";
import type { WriteOutcome } from "@/service/contract/outcomes";
import { createSendChain, type Change } from "./send-chain";

const done: WriteOutcome = { status: "done", result: null };
const failed: WriteOutcome = {
  status: "failed",
  error: { code: "Forbidden", message: "" },
};
const flush = () => new Promise((r) => setTimeout(r));

function setup() {
  const answers: ((o: WriteOutcome | Error) => void)[] = [];
  const sent: string[] = [];
  const settle = vi.fn<(c: Change, out: WriteOutcome) => void>();
  const chain = createSendChain({
    send: (c) => {
      sent.push("value" in c.op ? c.op.value : c.op.type);
      return new Promise((ok, no) =>
        answers.push((o) => (o instanceof Error ? no(o) : ok(o))),
      );
    },
    settle,
    asFailure: () => failed,
  });
  const push = (row: number, value: string) =>
    chain.push({
      row,
      kind: "change",
      op: { type: "setDetail", name: `d${row}`, value },
    });
  const answer = async (o: WriteOutcome | Error) => {
    answers.shift()?.(o);
    await flush();
  };
  return { chain, sent, settle, push, answer };
}

describe("send chain", () => {
  it("sends one change at a time, in order", async () => {
    const { sent, push, answer } = setup();
    push(1, "a");
    push(2, "b");
    push(1, "c");
    expect(sent).toEqual(["a"]);
    await answer(done);
    expect(sent).toEqual(["a", "b"]);
    await answer(done);
    expect(sent).toEqual(["a", "b", "c"]);
  });

  it("keeps an answered change for the list, and drops a failed one before reporting it", async () => {
    const { chain, settle, push, answer } = setup();
    push(1, "a");
    push(1, "b");
    await answer(done);
    expect(chain.changes.map((c) => c.state)).toEqual(["settled", "sent"]);
    settle.mockImplementation(() => expect(chain.changes).toHaveLength(1));
    await answer(failed);
    expect(settle).toHaveBeenCalledTimes(2);
  });

  it("reports a thrown error as a failure and goes on", async () => {
    const { sent, settle, push, answer } = setup();
    push(1, "a");
    push(1, "b");
    await answer(Object.assign(new Error("no"), { code: "BadRequest" }));
    expect(settle).toHaveBeenCalledWith(expect.anything(), failed);
    expect(sent).toEqual(["a", "b"]);
  });

  it("asks once more when the worker stopped before it answered", async () => {
    const { sent, settle, push, answer } = setup();
    push(1, "a");
    await answer(new Error("The message channel closed."));
    expect(sent).toEqual(["a", "a"]);
    expect(settle).not.toHaveBeenCalled();
    await answer(done);
    expect(settle).toHaveBeenCalledWith(expect.anything(), done);
  });

  it("says nothing about a change that was taken out while it was sent", async () => {
    const { chain, sent, settle, push, answer } = setup();
    push(1, "a");
    chain.remove(() => true);
    push(2, "b");
    expect(sent).toEqual(["a", "b"]);
    await answer(done);
    expect(settle).not.toHaveBeenCalled();
  });

  it("flush sends at once what does not wait for an answer on its own row", () => {
    const { chain, sent, push } = setup();
    push(1, "a");
    push(1, "b");
    push(2, "c");
    expect(chain.losesOnClose).toBe(true);
    chain.flush();
    expect(sent).toEqual(["a", "c"]);
    expect(chain.losesOnClose).toBe(true);
  });

  it("loses nothing on close when every change is sent or stands alone", () => {
    const { chain, push } = setup();
    expect(chain.losesOnClose).toBe(false);
    push(1, "a");
    push(2, "b");
    expect(chain.losesOnClose).toBe(false);
  });
});
