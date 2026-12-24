import { STORAGE_KEYS, readKey, removeKey, writeKey } from "@/platform/storage";
import { BACKEND_TYPES, type BackendConfig } from "@/backends/types";

export type { BackendConfig };

/** HLD §10, excel LLD §4.1: stored in storage.sync under sh:backend, in each type's key names. */
type StoredConfig =
  | { type: "google-sheets"; sheetId: string; sheetName?: string }
  | { type: "excel"; fileId: string; fileName?: string };

const KEYS = {
  "google-sheets": { id: "sheetId", name: "sheetName" },
  excel: { id: "fileId", name: "fileName" },
} as const;

function decode(v: unknown): BackendConfig | null {
  if (typeof v !== "object" || v === null) return null;
  const r = v as Record<string, unknown>;
  const type = BACKEND_TYPES.find((t) => t === r.type);
  if (type === undefined) return null;
  const id = r[KEYS[type].id];
  if (typeof id !== "string") return null;
  const config: BackendConfig = { type, id };
  const name = r[KEYS[type].name];
  if (typeof name === "string") config.name = name;
  return config;
}

function encode(c: BackendConfig): StoredConfig {
  const keys = KEYS[c.type];
  return {
    type: c.type,
    [keys.id]: c.id,
    ...(c.name === undefined ? {} : { [keys.name]: c.name }),
  } as StoredConfig;
}

export async function readBackendConfig(): Promise<BackendConfig | null> {
  return decode(await readKey<unknown>("sync", STORAGE_KEYS.backend));
}

/**
 * Identity of the tracker a config points at; queue entries are stamped with
 * it: `google-sheets:<sheetId>` or `excel:<fileId>`.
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
