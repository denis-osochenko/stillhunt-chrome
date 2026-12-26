import { describe, expect, it } from "vitest";
import type { FailedWrite, PendingDetail } from "@/service/contract/snapshot";
import { settingsSnap } from "@@/test/helpers/settings";
import { createMessage, failureText } from "./message.svelte";

const change = { kind: "setValue", name: "A", value: "2" } as const;
const pending = (over: Partial<PendingDetail> = {}): PendingDetail => ({
  id: "q1",
  type: "changeDetails",
  key: "",
  change,
  attempts: 1,
  ...over,
});
const failed = (id: string, message: string): FailedWrite => ({
  id,
  type: "changeDetails",
  key: "",
  company: "A",
  error: { code: "RowNotFound", message },
  at: 1,
});
const old = [{ name: "A", value: "1" }];

function waits() {
  const m = createMessage();
  m.start();
  m.say("Waits.");
  m.wait("q1", change, "A saved.");
  return m;
}

describe("message", () => {
  it("shows a missing row's own words, and the reason of any other failure", () => {
    const e = { code: "RowNotFound", message: "A is gone." } as const;
    expect(failureText({ status: "failed", error: e })).toBe("A is gone.");
    expect(
      failureText({ status: "failed", error: { ...e, code: "ReadOnly" } }),
    ).toBe("Could not save: A is gone.");
  });

  it("stays while the change waits, and says it is saved once it was written", () => {
    const m = waits();
    m.follow(settingsSnap({ details: old, pending: [pending()] }));
    expect(m.text).toBe("Waits.");
    m.follow(
      settingsSnap({ details: old, pending: [pending({ written: true })] }),
    );
    expect(m.text).toBe("Waits.");
    // The sheet changed again since: it was saved all the same.
    m.follow(settingsSnap({ details: old }));
    expect(m.text).toBe("A saved.");
  });

  it("goes when the change went without being written", () => {
    const m = waits();
    expect(m.follow(settingsSnap({ details: old }))).toEqual({
      gone: ["q1"],
      failed: [],
    });
    expect(m.text).toBe("");
  });

  it("shows every refusal once, oldest first, and keeps following the other change", () => {
    const m = waits();
    const snap = settingsSnap({
      details: old,
      failed: [failed("b", "B."), failed("a", "A.")],
      pending: [pending()],
    });
    expect(m.follow(snap)).toEqual({ gone: ["b", "a"], failed: ["b", "a"] });
    expect(m.text).toBe("A. B.");
    expect(m.follow(snap).failed).toEqual([]);
    m.follow(settingsSnap({ details: [{ name: "A", value: "2" }] }));
    expect(m.text).toBe("A. B. A saved.");
    m.start();
    m.say("C saved.");
    expect(m.text).toBe("C saved.");
  });

  it("keeps a refusal when the next one comes in a later copy", () => {
    const m = createMessage();
    m.follow(settingsSnap({ failed: [failed("a", "A.")] }));
    m.follow(settingsSnap({ failed: [failed("b", "B.")] }));
    m.say("C saved.");
    expect(m.text).toBe("A. B. C saved.");
  });

  it("keeps the row a removal took out until the tracker changes", () => {
    const m = createMessage();
    const removed = { ...old[0], after: null, gap: 1, cells: [] } as never;
    m.follow(settingsSnap({ pending: [pending({ sent: { removed } })] }));
    m.follow(settingsSnap());
    expect(m.takenBy("q1")).toEqual(removed);
    m.reset();
    expect(m.takenBy("q1")).toBeUndefined();
  });
});
