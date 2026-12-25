import { STORAGE_KEYS, readKey, removeKey, writeKey } from "@/platform/storage";
import { BACKEND_TYPES, type BackendConfig } from "@/backends/types";

export type { BackendConfig };

/** HLD §10: stored in storage.sync under sh:backend. Sheets keeps its own key names. */
interface StoredSheet {
  type: "google-sheets";
  sheetId: string;
  sheetName?: string;
}

/** excel HLD §3: the file's id and its display name. */
interface StoredExcel {
  type: "excel-file";
  fileId: string;
  fileName?: string;
}

type StoredConfig = StoredSheet | StoredExcel;

function decode(v: unknown): BackendConfig | null {
  if (typeof v !== "object" || v === null) return null;
  const r = v as Record<string, unknown>;
  const type = BACKEND_TYPES.find((t) => t === r.type);
  if (type === "excel-file") {
    if (typeof r.fileId !== "string") return null;
    const config: BackendConfig = { type, id: r.fileId };
    if (typeof r.fileName === "string") config.name = r.fileName;
    return config;
  }
  if (type === undefined || typeof r.sheetId !== "string") return null;
  const config: BackendConfig = { type, id: r.sheetId };
  if (typeof r.sheetName === "string") config.name = r.sheetName;
  return config;
}

function encode(c: BackendConfig): StoredConfig {
  if (c.type === "excel-file") {
    const stored: StoredExcel = { type: c.type, fileId: c.id };
    if (c.name !== undefined) stored.fileName = c.name;
    return stored;
  }
  const stored: StoredSheet = { type: c.type, sheetId: c.id };
  if (c.name !== undefined) stored.sheetName = c.name;
  return stored;
}

export async function readBackendConfig(): Promise<BackendConfig | null> {
  return decode(await readKey<unknown>("sync", STORAGE_KEYS.backend));
}

/**
 * Identity of the tracker a config points at; queue entries are stamped with
 * it: `google-sheets:<sheetId>`.
 */
export function configKey(c: BackendConfig | null): string | undefined {
  if (c === null) return undefined;
  return `${c.type}:${c.id}`;
}

/** Stores the config in storage.sync; null removes it. */
export async function writeBackendConfig(
  c: BackendConfig | null,
): Promise<void> {
  if (c === null) await removeKey("sync", STORAGE_KEYS.backend);
  else await writeKey("sync", STORAGE_KEYS.backend, encode(c));
}
