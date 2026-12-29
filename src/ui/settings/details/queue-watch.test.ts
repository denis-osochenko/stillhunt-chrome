import { describe, expect, it } from "vitest";
import type { PendingDetail } from "@/service/contract/snapshot";
import { snap } from "@@/test/helpers/details-section";
import { createQueueWatch } from "./queue-watch";

const op = (name: string): PendingDetail["op"] => ({
  type: "setDetail",
  name,
  value: "v",
});
const waiting = (...pendingDetails: PendingDetail[]) =>
  snap({ pendingDetails });

describe("createQueueWatch", () => {
  it("tells once, newest first, which changes left the queue", () => {
    const q = createQueueWatch();
    q.see(waiting({ id: "1", op: op("a") }, { id: "2", op: op("b") }));
    expect(q.left(waiting({ id: "2", op: op("b") })).map((c) => c.id)).toEqual([
      "1",
    ]);
    q.see(waiting({ id: "3", op: op("c") }));
    expect(q.left(snap()).map((c) => c.id)).toEqual(["3", "2"]);
    expect(q.left(snap())).toEqual([]);
  });

  it("knows a written change from a copy that was never shown", () => {
    const q = createQueueWatch();
    q.see(waiting({ id: "1", op: op("a") }, { id: "2", op: op("b") }));
    q.see(waiting({ id: "1", op: op("a"), written: true }));
    q.see(snap({ failedDetails: [{ id: "2" }] as never }));
    expect(q.left(snap()).map((c) => [c.id, c.written])).toEqual([
      ["2", false],
      ["1", true],
    ]);
  });
});
