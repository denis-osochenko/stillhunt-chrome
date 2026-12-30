import { describe, expect, it } from "vitest";
import { NOT_CONFIGURED } from "../contract/outcomes";
import { emptySnapshot } from "../contract/snapshot";
import { EndedNames } from "./ended-names";
import type { QueueEntry } from "./queue";

const added = (id: string, target: string): QueueEntry => ({
  id,
  target,
  op: {
    type: "changeDetail",
    change: { kind: "add", name: "Site", value: "" },
  },
  createdAt: 1,
  attempts: 0,
});
const next = emptySnapshot(NOT_CONFIGURED, {
  pendingWrites: 0,
  droppedWrites: 0,
});

describe("EndedNames", () => {
  it("publishes only the names of the current tracker", () => {
    const ended = new EndedNames();
    ended.add(added("1", "google-sheets:a"));
    ended.add(added("2", "google-sheets:b"));
    expect(ended.publish(null, next, "google-sheets:b")).toEqual([{ id: "2" }]);
  });
});
