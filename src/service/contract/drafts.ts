/**
 * add-page HLD §5.3. Popup drafts by tab id in storage.local under sh:drafts,
 * keyed by the tab id as a string. storage.local is trusted-only (initial §10),
 * so no content script can read a draft. Entries that do not match the Draft
 * shape are ignored on read.
 */
import { STORAGE_KEYS, readKey, removeKey, writeKey } from "@/platform/storage";

export interface Draft {
  company: string;
  title: string;
  link: string;
  linkEdited: boolean;
  status: string;
  salary: string;
  notes: string;
  updatedAt: number;
  /** Sent to an Excel file, the outcome unknown (excel LLD §9). */
  sent?: boolean;
}

type DraftMap = Record<string, Draft>;

function validDraft(v: unknown): v is Draft {
  if (typeof v !== "object" || v === null) return false;
  const d = v as Record<string, unknown>;
  return (
    typeof d.company === "string" &&
    typeof d.title === "string" &&
    typeof d.link === "string" &&
    typeof d.linkEdited === "boolean" &&
    typeof d.status === "string" &&
    typeof d.salary === "string" &&
    typeof d.notes === "string" &&
    typeof d.updatedAt === "number"
  );
}

/** The whole map with malformed entries dropped; a bad top-level value reads as empty. */
async function readAll(): Promise<DraftMap> {
  const v = await readKey<unknown>("local", STORAGE_KEYS.drafts);
  if (typeof v !== "object" || v === null || Array.isArray(v)) return {};
  const out: DraftMap = {};
  for (const [tabId, entry] of Object.entries(v)) {
    if (validDraft(entry)) out[tabId] = entry;
  }
  return out;
}

export async function readDraft(tabId: number): Promise<Draft | null> {
  return (await readAll())[String(tabId)] ?? null;
}

export async function writeDraft(tabId: number, d: Draft): Promise<void> {
  const all = await readAll();
  all[String(tabId)] = d;
  await writeKey("local", STORAGE_KEYS.drafts, all);
}

/** Drops one tab's draft; the key itself goes when no draft is left. */
export async function dropDraft(tabId: number): Promise<void> {
  const all = await readAll();
  const key = String(tabId);
  if (!(key in all)) return;
  const rest = Object.fromEntries(
    Object.entries(all).filter(([id]) => id !== key),
  );
  if (Object.keys(rest).length === 0)
    await removeKey("local", STORAGE_KEYS.drafts);
  else await writeKey("local", STORAGE_KEYS.drafts, rest);
}

export async function clearDrafts(): Promise<void> {
  await removeKey("local", STORAGE_KEYS.drafts);
}
