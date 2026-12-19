/** The tracker's RPC map: one shared request/response type map for every context. */
import type { CellChanges, CellValues, TrackerPreview } from "@/backends/types";
import { createRpc, type Caller } from "@/platform/rpc";
import type { PageSnapshot } from "@/tracker/page-view";
import type { NewRow } from "@/tracker/rows";
import type { SettingKey } from "@/tracker/settings";
import type {
  LabelDef,
  LocalDate,
  RowRef,
  StatusMode,
  UndoRecord,
} from "@/tracker/types";
import type { PageHealth } from "./page-snapshot";
import type { TrackerSnapshot } from "./snapshot";
import type {
  CreateParams,
  CreateResult,
  OpenParams,
  WriteOutcome,
} from "./outcomes";

export interface RpcMap {
  "tracker.load": { params: undefined; result: TrackerSnapshot };
  "tracker.refresh": { params: undefined; result: TrackerSnapshot };
  "tracker.insertRow": { params: NewRow; result: WriteOutcome };
  "tracker.setStatus": {
    params: { ref: RowRef; label: string; expected: string[] };
    result: WriteOutcome;
  };
  "tracker.updateCells": {
    params: { ref: RowRef; changes: CellChanges; expected: CellValues };
    result: WriteOutcome;
  };
  /** board HLD §11: undoes a saved status move. */
  "tracker.undoStatus": {
    params: {
      ref: RowRef;
      undo: UndoRecord;
      updatedOn: LocalDate | "";
      expected: string[];
    };
    result: WriteOutcome;
  };
  /** board HLD §11: removes a waiting write by its queue entry id. */
  "tracker.cancelPending": {
    params: { id: string };
    result: "cancelled" | "notFound";
  };
  /** board HLD §11: the board has shown these failed writes. */
  "tracker.ackFailed": { params: { ids: string[] }; result: undefined };
  "tracker.setStatusMode": {
    params: { mode: StatusMode };
    result: WriteOutcome;
  };
  "tracker.addLabels": { params: { defs: LabelDef[] }; result: WriteOutcome };
  "tracker.create": { params: CreateParams; result: CreateResult };
  "tracker.open": { params: OpenParams; result: TrackerSnapshot };
  "tracker.discardPending": { params: undefined; result: undefined };
  /** add-page HLD §6: writes one Settings row. */
  "tracker.setSetting": {
    params: { key: SettingKey; value: string };
    result: WriteOutcome;
  };
  /** add-page HLD §4.2: re-checks access (Switch or Reconnect), then reloads. */
  "tracker.reconnect": { params: undefined; result: TrackerSnapshot };
  /** The options page calls this after an interactive sign-in or sign-out. */
  "auth.changed": { params: { signedIn: boolean }; result: undefined };
  "ui.openOptions": { params: undefined; result: undefined };
  /** The content script's view: company, title, status and date only. */
  "page.load": { params: { force: boolean }; result: PageSnapshot };
  "site.health": {
    params: { siteId: string; state: PageHealth };
    result: undefined;
  };
  "site.choose": {
    params: { siteId: string; on: boolean };
    result: WriteOutcome;
  };
  "site.dismiss": { params: { siteId: string }; result: undefined };
  "tracker.inspect": { params: { fileId: string }; result: TrackerPreview };
  "tracker.disconnect": { params: undefined; result: TrackerSnapshot };
}

const PAGE_ONLY: readonly Caller[] = ["page"];
const ANY: readonly Caller[] = ["page", "content"];

/** Content scripts run in web pages; they get the read-only and health calls only. */
export const RPC_CALLERS: Record<keyof RpcMap, readonly Caller[]> = {
  "page.load": ANY,
  "site.health": ANY,
  "ui.openOptions": ANY,
  "site.choose": PAGE_ONLY,
  "site.dismiss": PAGE_ONLY,
  "tracker.load": PAGE_ONLY,
  "tracker.refresh": PAGE_ONLY,
  "tracker.insertRow": PAGE_ONLY,
  "tracker.setStatus": PAGE_ONLY,
  "tracker.updateCells": PAGE_ONLY,
  "tracker.undoStatus": PAGE_ONLY,
  "tracker.cancelPending": PAGE_ONLY,
  "tracker.ackFailed": PAGE_ONLY,
  "tracker.setStatusMode": PAGE_ONLY,
  "tracker.addLabels": PAGE_ONLY,
  "tracker.create": PAGE_ONLY,
  "tracker.open": PAGE_ONLY,
  "tracker.discardPending": PAGE_ONLY,
  "tracker.inspect": PAGE_ONLY,
  "tracker.disconnect": PAGE_ONLY,
  "tracker.setSetting": PAGE_ONLY,
  "tracker.reconnect": PAGE_ONLY,
  "auth.changed": PAGE_ONLY,
};

export const { callRpc, registerRpc } = createRpc<RpcMap>();
