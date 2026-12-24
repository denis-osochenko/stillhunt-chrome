import { STORAGE_KEYS, readKey, removeKey, writeKey } from "@/platform/storage";
import { BACKEND_TYPES, type BackendConfig } from "@/backends/types";

export type { BackendConfig };

/** HLD §10: stored in storage.sync under sh:backend. Each type names its file in its own keys. */
const KEYS = {
  "google-sheets": { id: "sheetId", name: "sheetName" },
  excel: { id: "fileId", name: "fileName" },
} as const satisfies Record<
  BackendConfig["type"],
  { id: string; name: string }
>;

function decode(v: unknown): BackendConfig | null {
  if (typeof v !== "object" || v === null) return null;
  const r = v as Record<string, unknown>;
  const type = BACKEND_TYPES.find((t) => t === r.type);
  if (type === undefined) return null;
  const keys = KEYS[type];
  const id = r[keys.id];
  const name = r[keys.name];
  if (typeof id !== "string") return null;
  const config: BackendConfig = { type, id };
  if (typeof name === "string") config.name = name;
  return config;
}

function encode(c: BackendConfig): Record<string, string> {
  const keys = KEYS[c.type];
  const stored: Record<string, string> = { type: c.type, [keys.id]: c.id };
  if (c.name !== undefined) stored[keys.name] = c.name;
  return stored;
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
