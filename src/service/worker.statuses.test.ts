import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { PAGE_SENDER, sendMessagesAs } from "@@/test/helpers/rpc";
import { rowKey } from "@/tracker/keys";
import type { WriteOutcome } from "./contract/outcomes";
import { callRpc } from "./contract/tracker-rpc";
import type { TrackerService } from "./tracker-service";
import { startWorker } from "./worker";

const ref = { key: rowKey("Acme", "Engineer"), rowNumber: 2 };
const done: WriteOutcome = { status: "done", result: null };

describe("the RPCs that can add a status", () => {
  const write = vi.fn(async () => done);

  beforeEach(() => {
    fakeBrowser.reset();
    sendMessagesAs(PAGE_SENDER);
    write.mockClear();
    startWorker({
      service: { write, retry: async () => {} } as unknown as TrackerService,
      openOptions: async () => {},
      openBoard: async () => {},
      onOnline: () => {},
    });
  });

  it("a job's new category stays beside its fields, not among them", async () => {
    const fields = { company: "Acme", title: "Eng", status: "Phone screen" };
    await callRpc("tracker.insertRow", { ...fields, newUnder: "" });
    await callRpc("tracker.insertRow", fields);
    expect(write.mock.calls).toEqual([
      [{ type: "insertRow", fields, newUnder: "" }],
      [{ type: "insertRow", fields }],
    ]);
  });

  it("a move and its undo pass on the category and the status that was added", async () => {
    const move = { ref, label: "Phone screen", expected: ["Saved"] };
    const undo = {
      ref,
      undo: { kind: "restore" as const, previousCell: "Saved" },
      updatedOn: "",
      expected: ["Phone screen"],
      added: { label: "Phone screen", category: "Applied" },
    };
    await callRpc("tracker.setStatus", { ...move, newUnder: "Applied" });
    await callRpc("tracker.undoStatus", undo);
    expect(write.mock.calls).toEqual([
      [{ type: "setStatus", ...move, newUnder: "Applied" }],
      [{ type: "undoStatus", ...undo }],
    ]);
  });
});
