import {
  STORAGE_KEYS,
  readKey,
  removeKey,
  watchKey,
  writeKey,
} from "@/platform/storage";
import { BACKEND_TYPES, type BackendConfig } from "@/backends/types";

export type { BackendConfig };

/** HLD §10: stored in storage.sync under sh:backend; the key names depend on the type (Excel HLD §4). */
type StoredConfig =
  | { type: "google-sheets"; sheetId: string; sheetName?: string }
  | { type: "excel"; fileId: string; fileName?: string };

const keys = (type: BackendConfig["type"]) =>
  type === "excel"
    ? ({ id: "fileId", name: "fileName" } as const)
    : ({ id: "sheetId", name: "sheetName" } as const);

function decode(v: unknown): BackendConfig | null {
  if (typeof v !== "object" || v === null) return null;
  const r = v as Record<string, unknown>;
  const type = BACKEND_TYPES.find((t) => t === r.type);
  if (type === undefined) return null;
  const { [keys(type).id]: id, [keys(type).name]: name } = r;
  if (typeof id !== "string") return null;
  const config: BackendConfig = { type, id };
  if (typeof name === "string") config.name = name;
  return config;
}

function encode(c: BackendConfig): StoredConfig {
  const k = keys(c.type);
  const stored = { type: c.type, [k.id]: c.id };
  if (c.name !== undefined) stored[k.name] = c.name;
  return stored as StoredConfig;
}

export async function readBackendConfig(): Promise<BackendConfig | null> {
  return decode(await readKey<unknown>("sync", STORAGE_KEYS.backend));
}

/** Calls back when the stored config changes, here or on another computer of the profile. */
export const onBackendConfig = (cb: () => void): (() => void) =>
  watchKey("sync", STORAGE_KEYS.backend, cb);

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
