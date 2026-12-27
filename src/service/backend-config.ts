import { STORAGE_KEYS, readKey, removeKey, writeKey } from "@/platform/storage";
import { BACKEND_TYPES, type BackendConfig } from "@/backends/types";

export type { BackendConfig };

/** HLD §10: stored in storage.sync under sh:backend, in the Sheets key names for every type (an Excel file's random ID and its file name). */
interface StoredConfig {
  type: BackendConfig["type"];
  sheetId: string;
  sheetName?: string;
}

function decode(v: unknown): BackendConfig | null {
  if (typeof v !== "object" || v === null) return null;
  const r = v as Record<string, unknown>;
  const type = BACKEND_TYPES.find((t) => t === r.type);
  if (type === undefined || typeof r.sheetId !== "string") return null;
  const config: BackendConfig = { type, id: r.sheetId };
  if (typeof r.sheetName === "string") config.name = r.sheetName;
  return config;
}

function encode(c: BackendConfig): StoredConfig {
  const stored: StoredConfig = { type: c.type, sheetId: c.id };
  if (c.name !== undefined) stored.sheetName = c.name;
  return stored;
}

export async function readBackendConfig(): Promise<BackendConfig | null> {
  return decode(await readKey<unknown>("sync", STORAGE_KEYS.backend));
}

/**
 * Identity of the tracker a config points at; queue entries are stamped with
 * it: `google-sheets:<sheetId>`, `excel:<file ID>`.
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
