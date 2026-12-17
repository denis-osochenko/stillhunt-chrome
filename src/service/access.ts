/**
 * add-page HLD §4. Per-connection tracker access, stored in storage.local
 * under sh:access. A record for another tracker, a malformed one, or none
 * reads as `edit`.
 */
import { PRODUCT_NAME } from "../config";
import { TrackerError, type TrackerErrorInfo } from "../errors";
import {
  STORAGE_KEYS,
  readKey,
  removeKey,
  writeKey,
} from "../platform/storage";
import type { WriteOutcome } from "./outcomes";
import type { WriteQueue } from "./queue";
import type { BackendHandle } from "./types";

export type Access = "edit" | "read-only";

interface AccessRecord {
  target: string;
  access: Access;
  checkedAt: number;
}

export const READ_ONLY_ERROR: TrackerErrorInfo = {
  code: "ReadOnly",
  message: "This spreadsheet is view-only.",
};

/** A view-only file can't be given a schema, so it must already have one. */
export async function requireTracker(
  handle: BackendHandle,
  name: string,
): Promise<void> {
  try {
    await handle.backend.load();
  } catch (e) {
    if (e instanceof TrackerError && e.code === "SchemaInvalid")
      throw new TrackerError(
        "ReadOnly",
        `“${name}” is view-only and has no Company and Title columns, so ${PRODUCT_NAME} can't use it. Ask the owner for edit access, or pick another spreadsheet.`,
      );
    throw e;
  }
}

function valid(v: unknown): v is AccessRecord {
  if (typeof v !== "object" || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r.target === "string" &&
    (r.access === "edit" || r.access === "read-only") &&
    typeof r.checkedAt === "number"
  );
}

/** The stored access for `target` (the current tracker's config key). */
export async function readAccess(target: string | undefined): Promise<Access> {
  if (target === undefined) return "edit";
  const v = await readKey<unknown>("local", STORAGE_KEYS.access);
  return valid(v) && v.target === target ? v.access : "edit";
}

export async function writeAccess(
  target: string,
  access: Access,
  now: number,
): Promise<void> {
  const record: AccessRecord = { target, access, checkedAt: now };
  await writeKey("local", STORAGE_KEYS.access, record);
}

export async function clearAccess(): Promise<void> {
  await removeKey("local", STORAGE_KEYS.access);
}

/**
 * HLD §4.2: after a Forbidden, asks Drive whether the file is really view-only
 * and stores `read-only` if so. True when access flipped. A failing check
 * leaves the access unchanged.
 */
export async function demoteIfViewOnly(
  canEdit: (sheetId: string) => Promise<boolean>,
  target: string,
  sheetId: string,
  now: number,
): Promise<boolean> {
  try {
    if (await canEdit(sheetId)) return false;
  } catch (e) {
    console.warn("Could not check the spreadsheet's access", e);
    return false;
  }
  await writeAccess(target, "read-only", now);
  return true;
}

/** Fails every queued entry with ReadOnly once access flipped; the callback reports each outcome. */
export async function failQueued(
  queue: WriteQueue,
  settle: (id: string, outcome: WriteOutcome) => void,
): Promise<void> {
  for (const e of await queue.load()) {
    await queue.remove(e.id);
    settle(e.id, { status: "failed", error: READ_ONLY_ERROR });
  }
}
