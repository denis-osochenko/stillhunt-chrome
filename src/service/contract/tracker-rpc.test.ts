import { describe, expect, it } from "vitest";
import { RPC, RPC_CALLERS, type RpcMap } from "./tracker-rpc";
import type { Caller } from "@/platform/rpc";

const PAGE: readonly Caller[] = ["page"];
const ANY: readonly Caller[] = ["page", "content"];

/** Hand-copied permissions: a changed caller list must fail here. */
const EXPECTED: Record<keyof RpcMap, readonly Caller[]> = {
  "page.load": ANY,
  "site.health": ANY,
  "ui.openOptions": ANY,
  "site.choose": PAGE,
  "site.dismiss": PAGE,
  "tracker.load": PAGE,
  "tracker.refresh": PAGE,
  "tracker.insertRow": PAGE,
  "tracker.setStatus": PAGE,
  "tracker.updateCells": PAGE,
  "tracker.undoStatus": PAGE,
  "tracker.cancelPending": PAGE,
  "tracker.ackFailed": PAGE,
  "tracker.setStatusMode": PAGE,
  "tracker.addLabels": PAGE,
  "tracker.create": PAGE,
  "tracker.open": PAGE,
  "tracker.discardPending": PAGE,
  "tracker.inspect": PAGE,
  "tracker.disconnect": PAGE,
  "tracker.setSetting": PAGE,
  "tracker.reconnect": PAGE,
  "tracker.renameDetail": PAGE,
  "tracker.setDetailValue": PAGE,
  "tracker.addDetail": PAGE,
  "tracker.removeDetail": PAGE,
  "tracker.restoreDetail": PAGE,
  "auth.changed": PAGE,
};

describe("RPC table", () => {
  it("lists every method with exactly its expected callers", () => {
    expect(Object.keys(RPC_CALLERS).sort()).toEqual(
      Object.keys(EXPECTED).sort(),
    );
    for (const [method, callers] of Object.entries(EXPECTED))
      expect([method, RPC_CALLERS[method as keyof RpcMap]]).toEqual([
        method,
        callers,
      ]);
  });

  it("derives RPC_CALLERS from the table", () => {
    for (const [method, def] of Object.entries(RPC))
      expect(RPC_CALLERS[method as keyof RpcMap]).toBe(def.callers);
  });

  it("refuses a content caller every page-only method", () => {
    const pageOnly = Object.entries(RPC_CALLERS).filter(
      ([, c]) => !c.includes("content"),
    );
    expect(pageOnly).toHaveLength(25);
    for (const [, callers] of pageOnly) expect(callers).toEqual(["page"]);
  });
});
