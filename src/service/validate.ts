/** Runtime checks for RPC params: nothing malformed reaches the write queue or the backend. */
import { MAX_NAME_LENGTH } from "@/config";
import { TrackerError } from "@/errors";
import { BACKEND_TYPES, type BackendType } from "@/backends/types";
import {
  DETAIL_NAME_MAX,
  DETAIL_VALUE_MAX,
  cleanDetailName,
  cleanDetailValue,
} from "@/tracker/details";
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
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Raw text of a detail name or value before cleaning: bounds the input, not the stored text. */
const DETAIL_RAW_MAX = 2000;
/** The longest text a Sheets cell holds: what the sheet can show for a name or value it already has. */
const CELL_TEXT_MAX = 50000;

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

/**
 * my-details PRD §3: a name the user types (added or renamed): trimmed, 1 to 40
 * characters. Checked against the other names by the backend, not here.
 */
function typedDetailName(v: unknown, what: string): string {
  const clean = cleanDetailName(str(v, what, DETAIL_RAW_MAX));
  if (clean === "" || [...clean].length > DETAIL_NAME_MAX) bad(what);
  return clean;
}

/**
 * A name the caller shows, matched through `fold`: trimmed and not empty. Not
 * held to the 40-character limit, so a name typed by hand in the sheet still
 * finds its row.
 */
function shownDetailName(v: unknown, what: string): string {
  const clean = cleanDetailName(str(v, what, CELL_TEXT_MAX));
  if (clean === "") bad(what);
  return clean;
}

/** my-details PRD §3: a value is cleaned to one line and at most 500 characters; empty is allowed. */
function detailValue(v: unknown, what: string): string {
  const clean = cleanDetailValue(str(v, what, DETAIL_RAW_MAX));
  if ([...clean].length > DETAIL_VALUE_MAX) bad(what);
  return clean;
}

/** An undo's value: whatever the row held, so the limit of a typed value does not apply (my-details PRD §6, M8). */
function storedDetailValue(v: unknown, what: string): string {
  return cleanDetailValue(str(v, what, CELL_TEXT_MAX));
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

type Validators = { [K in keyof RpcMap]: (p: unknown) => RpcMap[K]["params"] };

export const VALIDATORS: Validators = {
  "tracker.load": none,
  "tracker.refresh": none,
  "tracker.discardPending": none,
  "tracker.disconnect": none,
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
  "tracker.reconnect": none,
  "tracker.renameDetail": (p) => {
    const o = obj(p, "params");
    return {
      name: shownDetailName(o["name"], "name"),
      newName: typedDetailName(o["newName"], "newName"),
    };
  },
  "tracker.setDetailValue": (p) => {
    const o = obj(p, "params");
    return {
      name: shownDetailName(o["name"], "name"),
      value: detailValue(o["value"], "value"),
    };
  },
  "tracker.addDetail": (p) => {
    const o = obj(p, "params");
    return {
      name: typedDetailName(o["name"], "name"),
      value: detailValue(o["value"], "value"),
    };
  },
  "tracker.removeDetail": (p) => ({
    name: shownDetailName(obj(p, "params")["name"], "name"),
  }),
  "tracker.restoreDetail": (p) => {
    const o = obj(p, "params");
    const after = o["after"];
    return {
      name: shownDetailName(o["name"], "name"),
      value: storedDetailValue(o["value"], "value"),
      after: after === null ? null : shownDetailName(after, "after"),
    };
  },
  /** my-details PRD §6: `section` is absent or "my-details". */
  "ui.openOptions": (p) => {
    if (p === undefined) return undefined;
    const section = obj(p, "params")["section"];
    if (section === undefined) return {};
    if (section !== "my-details") bad("section");
    return { section: "my-details" };
  },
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
