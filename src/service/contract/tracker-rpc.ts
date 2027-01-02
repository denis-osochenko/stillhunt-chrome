/** The tracker's RPC map: one shared request/response type map for every context. */
import type {
  BackendType,
  CellChanges,
  CellValues,
  TrackerPreview,
} from "@/backends/types";
import { createRpc, type Caller } from "@/platform/rpc";
import type { PageSnapshot } from "@/tracker/page-view";
import type { DetailEdit } from "@/tracker/details";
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

/** One method: who may call it, plus its parameter and result types (type-level only). */
interface RpcDef<P, R> {
  readonly callers: readonly Caller[];
  readonly types?: { params: P; result: R };
}
const rpc = <P, R>(callers: readonly Caller[]): RpcDef<P, R> => ({ callers });
type ParamsOf<D> = D extends { types?: { params: infer P } } ? P : never;
type ResultOf<D> = D extends { types?: { result: infer R } } ? R : never;

/** One change to My details. */
export interface DetailRequest {
  /** Made by the page, so that it can undo a removal that is not answered yet. */
  id: string;
  /** `source.id` of the tracker on the page. */
  tracker: string;
  change: DetailEdit;
}

/** A job to add; `newUnder` as in `TrackerBackend.insertRow`. */
export type NewJob = NewRow & { newUnder?: string };

const PAGE_ONLY: readonly Caller[] = ["page"];
/** Content scripts run in web pages; they get the read-only and health calls only. */
const ANY: readonly Caller[] = ["page", "content"];

/** Every method: its types and its callers on one line. */
export const RPC = {
  "tracker.load": rpc<undefined, TrackerSnapshot>(PAGE_ONLY),
  "tracker.refresh": rpc<undefined, TrackerSnapshot>(PAGE_ONLY),
  "tracker.insertRow": rpc<NewJob, WriteOutcome>(PAGE_ONLY),
  "tracker.setStatus": rpc<
    { ref: RowRef; label: string; expected: string[]; newUnder?: string },
    WriteOutcome
  >(PAGE_ONLY),
  "tracker.updateCells": rpc<
    { ref: RowRef; changes: CellChanges; expected: CellValues },
    WriteOutcome
  >(PAGE_ONLY),
  /** board HLD §11: undoes a saved status move. */
  "tracker.undoStatus": rpc<
    {
      ref: RowRef;
      undo: UndoRecord;
      updatedOn: LocalDate | "";
      expected: string[];
      added?: LabelDef;
    },
    WriteOutcome
  >(PAGE_ONLY),
  /** board HLD §11: removes a waiting write by its queue entry id. */
  "tracker.cancelPending": rpc<{ id: string }, "cancelled" | "notFound">(
    PAGE_ONLY,
  ),
  /** board HLD §11: the board has shown these failed writes. */
  "tracker.ackFailed": rpc<{ ids: string[] }, undefined>(PAGE_ONLY),
  "tracker.setStatusMode": rpc<{ mode: StatusMode }, WriteOutcome>(PAGE_ONLY),
  "tracker.addLabels": rpc<{ defs: LabelDef[] }, WriteOutcome>(PAGE_ONLY),
  "tracker.create": rpc<CreateParams, CreateResult>(PAGE_ONLY),
  "tracker.open": rpc<OpenParams, TrackerSnapshot>(PAGE_ONLY),
  "tracker.discardPending": rpc<undefined, undefined>(PAGE_ONLY),
  /** add-page HLD §6: writes one Settings row. */
  "tracker.setSetting": rpc<{ key: SettingKey; value: string }, WriteOutcome>(
    PAGE_ONLY,
  ),
  /** my-details HLD §6: one change to My details; `done` carries a DetailResult. */
  "tracker.changeDetail": rpc<DetailRequest, WriteOutcome>(PAGE_ONLY),
  /** my-details HLD §6.2: puts back what the removal with this id took out. */
  "tracker.undoRemoval": rpc<{ id: string }, WriteOutcome>(PAGE_ONLY),
  /** add-page HLD §4.2: re-checks access (Switch or Reconnect), then reloads. */
  "tracker.reconnect": rpc<undefined, TrackerSnapshot>(PAGE_ONLY),
  /** The options page calls this after an interactive sign-in or sign-out. */
  "auth.changed": rpc<{ signedIn: boolean }, undefined>(PAGE_ONLY),
  "ui.openOptions": rpc<undefined, undefined>(ANY),
  "ui.openBoard": rpc<undefined, undefined>(ANY),
  /** The content script's view: company, title, status and date only. */
  "page.load": rpc<{ force: boolean }, PageSnapshot>(ANY),
  "site.health": rpc<{ siteId: string; state: PageHealth }, undefined>(ANY),
  "site.choose": rpc<{ siteId: string; on: boolean }, WriteOutcome>(PAGE_ONLY),
  "site.dismiss": rpc<{ siteId: string }, undefined>(PAGE_ONLY),
  "tracker.inspect": rpc<{ type: BackendType; fileId: string }, TrackerPreview>(
    PAGE_ONLY,
  ),
  /** excel LLD §10.2: a page is open; the worker looks whether the file changed. */
  "tracker.poll": rpc<undefined, undefined>(PAGE_ONLY),
  /** `discardPending: false`: refused with `PendingWrites` while changes wait. */
  "tracker.disconnect": rpc<
    { discardPending: boolean } | undefined,
    TrackerSnapshot
  >(PAGE_ONLY),
} as const;

export type RpcMap = {
  [K in keyof typeof RPC]: {
    params: ParamsOf<(typeof RPC)[K]>;
    result: ResultOf<(typeof RPC)[K]>;
  };
};

export const RPC_CALLERS = Object.fromEntries(
  Object.entries(RPC).map(([name, def]) => [name, def.callers]),
) as Record<keyof RpcMap, readonly Caller[]>;

export const { callRpc, registerRpc } = createRpc<RpcMap>();
