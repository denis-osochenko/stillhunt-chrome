/** Runtime checks for RPC params: nothing malformed reaches the write queue or the backend. */
import { MAX_NAME_LENGTH } from "@/config";
import { TrackerError } from "@/errors";
import { BACKEND_TYPES, type BackendType } from "@/backends/types";
import {
  DETAIL_NAME_MAX,
  DETAIL_VALUE_MAX,
  type DetailChange,
  type RemovedDetail,
} from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { FIELD_LIMITS, type NewRow } from "@/tracker/rows";
import { SETTING_KEYS, type SettingKey } from "@/tracker/settings";
import type {
  CellValues,
  LabelDef,
  RowRef,
  StatusMode,
  UndoRecord,
} from "@/tracker/types";
import { siteById } from "@/sites/catalog";
import { PAGE_HEALTH_STATES, type PageHealth } from "@/sites/types";
import { FILE_ID } from "@/platform/picker-client";
import { FAILED_CAP } from "./published";
import type { RpcMap } from "./contract/tracker-rpc";

const QUEUE_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A cell edit may be as long as the longest field allows. */
const CELL_MAX = Math.max(...Object.values(FIELD_LIMITS));
/** The whole prior Status cell (a label chain), not a job field. */
const STATUS_CELL_MAX = 5000;
/** The most a Google Sheets cell holds: names and rows made by hand have no smaller limit. */
const SHEET_CELL_MAX = 50_000;
/** Columns of a removed row that Undo can carry. */
const ROW_CELLS_MAX = 200;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function bad(what: string): never {
  throw new TrackerError("BadRequest", `Invalid ${what}`);
}

function obj(v: unknown, what: string): Record<string, unknown> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) bad(what);
  return v as Record<string, unknown>;
}

function str(v: unknown, what: string, max: number, min = 0): string {
  if (typeof v !== "string" || v.length > max || v.length < min) bad(what);
  return v;
}

function optStr(
  o: Record<string, unknown>,
  key: string,
  max: number,
): string | undefined {
  return o[key] === undefined ? undefined : str(o[key], key, max);
}

function id(v: unknown, what: string): string {
  if (typeof v !== "string" || !FILE_ID.test(v)) bad(what);
  return v;
}

/** The queue's entry id: a `crypto.randomUUID()` (board HLD §11). */
function queueId(v: unknown, what: string): string {
  if (typeof v !== "string" || !QUEUE_ID.test(v)) bad(what);
  return v;
}

function bool(v: unknown, what: string): boolean {
  if (typeof v !== "boolean") bad(what);
  return v;
}

function optBool(o: Record<string, unknown>, key: string): boolean | undefined {
  return o[key] === undefined ? undefined : bool(o[key], key);
}

function date(v: unknown, what: string): string {
  if (typeof v !== "string" || !DATE.test(v)) bad(what);
  return v;
}

function statusMode(v: unknown): StatusMode {
  if (v !== "single" && v !== "history") bad("statusMode");
  return v;
}

function strings(v: unknown, what: string): string[] {
  if (!Array.isArray(v) || v.length > 200) bad(what);
  return v.map((x) => str(x, what, 100));
}

function ref(v: unknown): RowRef {
  const o = obj(v, "ref");
  const rowNumber = o["rowNumber"];
  // 0 is a card still waiting to be inserted (board HLD §11); rows resolve by key.
  if (
    typeof rowNumber !== "number" ||
    !Number.isInteger(rowNumber) ||
    rowNumber < 0
  )
    bad("ref");
  return { key: str(o["key"], "ref", 500, 1), rowNumber };
}

/** Header-keyed cells (board HLD §8.3). A null-prototype object keeps `__proto__` an ordinary key. */
function cells(v: unknown, what: string): CellValues {
  const entries = Object.entries(obj(v, what));
  if (entries.length > 20) bad(what);
  const out: CellValues = Object.create(null) as CellValues;
  for (const [k, val] of entries) {
    if (k.length < 1 || k.length > 200) bad(what);
    out[k] = str(val, what, CELL_MAX);
  }
  return out;
}

function undoRecord(v: unknown): UndoRecord {
  const o = obj(v, "undo");
  if (o["kind"] === "restore")
    return {
      kind: "restore",
      previousCell: str(o["previousCell"], "undo", STATUS_CELL_MAX),
    };
  if (o["kind"] === "removeLast")
    return { kind: "removeLast", label: str(o["label"], "undo", 100) };
  return bad("undo");
}

function discriminator(o: Record<string, unknown>): BackendType {
  const t = o["type"];
  if (!(BACKEND_TYPES as readonly unknown[]).includes(t)) bad("type");
  return t as BackendType;
}

function none(): undefined {
  return undefined;
}

function newRow(v: unknown): NewRow {
  const o = obj(v, "row");
  const row: NewRow = {
    company: str(o["company"], "company", FIELD_LIMITS.company),
    title: str(o["title"], "title", FIELD_LIMITS.title),
  };
  const link = optStr(o, "link", FIELD_LIMITS.link);
  if (link !== undefined) row.link = link;
  const status = optStr(o, "status", 100);
  if (status !== undefined) row.status = status;
  const salary = optStr(o, "salary", FIELD_LIMITS.salary);
  if (salary !== undefined) row.salary = salary;
  const notes = optStr(o, "notes", FIELD_LIMITS.notes);
  if (notes !== undefined) row.notes = notes;
  if (o["addedOn"] !== undefined) row.addedOn = date(o["addedOn"], "addedOn");
  if (o["updatedOn"] !== undefined)
    row.updatedOn = date(o["updatedOn"], "updatedOn");
  return row;
}

function labelDefs(v: unknown): LabelDef[] {
  if (!Array.isArray(v) || v.length > 200) bad("defs");
  return v.map((d) => {
    const o = obj(d, "defs");
    return {
      label: str(o["label"], "label", 100, 1),
      category: str(o["category"], "category", 100),
    };
  });
}

function index(v: unknown, what: string, min = 0): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min) bad(what);
  return v;
}

function cell(v: unknown, what: string): Cell {
  if (v === null || typeof v === "boolean" || Number.isFinite(v))
    return v as Cell;
  return str(v, what, SHEET_CELL_MAX);
}

/** The row an Undo puts back: as the sheet had it, so only the sheet's own limits apply. */
function removedDetail(v: unknown): RemovedDetail {
  const what = "removed";
  const o = obj(v, what);
  const rowCells = o["cells"];
  if (!Array.isArray(rowCells) || rowCells.length > ROW_CELLS_MAX) bad(what);
  const previous = o["previous"] === null ? null : obj(o["previous"], what);
  const out: RemovedDetail = {
    name: str(o["name"], what, SHEET_CELL_MAX, 1),
    value: str(o["value"], what, SHEET_CELL_MAX),
    index: index(o["index"], what, 1),
    previous: previous && {
      name: str(previous["name"], what, SHEET_CELL_MAX, 1),
      index: index(previous["index"], what, 1),
    },
    others: index(o["others"], what),
    cells: rowCells.map((c) => cell(c, what)),
  };
  if (o["formulas"] !== undefined) {
    const entries = Object.entries(obj(o["formulas"], what));
    if (entries.some(([k]) => !/^\d{1,3}$/.test(k))) bad(what);
    out.formulas = Object.fromEntries(
      entries.map(([k, f]) => [k, str(f, what, SHEET_CELL_MAX, 1)]),
    );
  }
  return out;
}

/** New texts keep the extension's limits; the name of an existing row may be longer. */
function detailChange(v: unknown): DetailChange {
  const o = obj(v, "change");
  const name = () => str(o["name"], "name", SHEET_CELL_MAX, 1);
  const value = () => str(o["value"], "value", DETAIL_VALUE_MAX);
  switch (o["kind"]) {
    case "add":
      return {
        kind: "add",
        name: str(o["name"], "name", DETAIL_NAME_MAX, 1),
        value: value(),
      };
    case "rename":
      return {
        kind: "rename",
        name: name(),
        to: str(o["to"], "to", DETAIL_NAME_MAX, 1),
      };
    case "setValue":
      return { kind: "setValue", name: name(), value: value() };
    case "remove":
      return { kind: "remove", name: name() };
    case "restore":
      return { kind: "restore", removed: removedDetail(o["removed"]) };
    default:
      return bad("change");
  }
}

type Validators = { [K in keyof RpcMap]: (p: unknown) => RpcMap[K]["params"] };

export const VALIDATORS: Validators = {
  "tracker.load": none,
  "tracker.refresh": none,
  "tracker.discardPending": none,
  "tracker.disconnect": none,
  "ui.openOptions": none,
  "tracker.insertRow": newRow,
  "tracker.setStatus": (p) => {
    const o = obj(p, "params");
    return {
      ref: ref(o["ref"]),
      label: str(o["label"], "label", 100),
      expected: strings(o["expected"], "expected"),
    };
  },
  "tracker.updateCells": (p) => {
    const o = obj(p, "params");
    return {
      ref: ref(o["ref"]),
      changes: cells(o["changes"], "changes"),
      expected: cells(o["expected"], "expected"),
    };
  },
  "tracker.undoStatus": (p) => {
    const o = obj(p, "params");
    const updatedOn =
      o["updatedOn"] === "" ? "" : date(o["updatedOn"], "updatedOn");
    return {
      ref: ref(o["ref"]),
      undo: undoRecord(o["undo"]),
      updatedOn,
      expected: strings(o["expected"], "expected"),
    };
  },
  "tracker.cancelPending": (p) => ({
    id: queueId(obj(p, "params")["id"], "id"),
  }),
  "tracker.ackFailed": (p) => {
    const ids = obj(p, "params")["ids"];
    if (!Array.isArray(ids) || ids.length > FAILED_CAP) bad("ids");
    return { ids: ids.map((x) => queueId(x, "ids")) };
  },
  "tracker.setStatusMode": (p) => ({
    mode: statusMode(obj(p, "params")["mode"]),
  }),
  "tracker.addLabels": (p) => ({ defs: labelDefs(obj(p, "params")["defs"]) }),
  "tracker.create": (p) => {
    const o = obj(p, "params");
    const out: RpcMap["tracker.create"]["params"] = {
      type: discriminator(o),
      statusMode: statusMode(o["statusMode"]),
    };
    const title = optStr(o, "title", MAX_NAME_LENGTH);
    if (title !== undefined) out.title = title;
    const discard = optBool(o, "discardPending");
    if (discard !== undefined) out.discardPending = discard;
    if (o["folderId"] !== undefined)
      out.folderId = id(o["folderId"], "folderId");
    return out;
  },
  "tracker.open": (p) => {
    const o = obj(p, "params");
    const out: RpcMap["tracker.open"]["params"] = {
      type: discriminator(o),
      fileId: id(o["fileId"], "fileId"),
      name: str(o["name"], "name", MAX_NAME_LENGTH),
    };
    const discard = optBool(o, "discardPending");
    if (discard !== undefined) out.discardPending = discard;
    return out;
  },
  "tracker.setSetting": (p) => {
    const o = obj(p, "params");
    const key = o["key"];
    if (typeof key !== "string" || !Object.hasOwn(SETTING_KEYS, key))
      bad("key");
    const max = key === "boardColumns" ? 1000 : 100;
    return { key: key as SettingKey, value: str(o["value"], "value", max) };
  },
  "tracker.editDetails": (p) => ({
    change: detailChange(obj(p, "params")["change"]),
  }),
  "tracker.reconnect": none,
  "tracker.inspect": (p) => ({
    fileId: id(obj(p, "params")["fileId"], "fileId"),
  }),
  "auth.changed": (p) => ({
    signedIn: bool(obj(p, "params")["signedIn"], "signedIn"),
  }),
  "page.load": (p) => ({ force: bool(obj(p, "params")["force"], "force") }),
  "site.choose": (p) => {
    const o = obj(p, "params");
    return {
      siteId: str(o["siteId"], "siteId", 40, 1),
      on: bool(o["on"], "on"),
    };
  },
  "site.dismiss": (p) => ({
    siteId: str(obj(p, "params")["siteId"], "siteId", 40, 1),
  }),
  "site.health": (p) => {
    const o = obj(p, "params");
    const state = o["state"];
    if (!(PAGE_HEALTH_STATES as readonly unknown[]).includes(state))
      bad("state");
    const siteId = str(o["siteId"], "siteId", 40, 1);
    if (siteById(siteId) === null) bad("siteId");
    return { siteId, state: state as PageHealth };
  },
};
