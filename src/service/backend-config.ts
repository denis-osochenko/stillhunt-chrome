import {
  STORAGE_KEYS,
  readKey,
  removeKey,
  writeKey,
} from "../platform/storage";

/** HLD §10: stored in storage.sync under sh:backend. */
export interface BackendConfig {
  type: "google-sheets";
  sheetId?: string;
  sheetName?: string;
}

export async function readBackendConfig(): Promise<BackendConfig | null> {
  const v = await readKey<unknown>("sync", STORAGE_KEYS.backend);
  if (typeof v !== "object" || v === null) return null;
  const type = (v as { type?: unknown }).type;
  if (type !== "google-sheets") return null;
  if (typeof (v as { sheetId?: unknown }).sheetId !== "string") return null;
  return v as BackendConfig;
}

/**
 * Identity of the tracker a config points at; queue entries are stamped with
 * it: `google-sheets:<sheetId>`.
 */
export function configKey(c: BackendConfig | null): string | undefined {
  if (c === null) return undefined;
  return `${c.type}:${c.sheetId ?? ""}`;
}

/** Stores the config in storage.sync; null removes it. */
export async function writeBackendConfig(
  c: BackendConfig | null,
): Promise<void> {
  if (c === null) await removeKey("sync", STORAGE_KEYS.backend);
  else await writeKey("sync", STORAGE_KEYS.backend, c);
}
