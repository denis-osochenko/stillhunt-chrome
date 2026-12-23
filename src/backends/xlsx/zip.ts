/** The zip container of an .xlsx, through fflate. Part bytes are kept exactly; the zip itself is rebuilt. */
import { unzipSync, zipSync } from "fflate";

/** The parts of a zip, by path, in archive order. Directory entries are left out. */
export function readZip(bytes: Uint8Array): Map<string, Uint8Array> {
  const files = unzipSync(bytes);
  const parts = new Map<string, Uint8Array>();
  for (const name of Object.keys(files)) {
    if (name.endsWith("/")) continue;
    const data = files[name];
    if (data !== undefined) parts.set(name, data);
  }
  return parts;
}

/** A zip of `parts`, written in map order ([Content_Types].xml first when it is first). */
export function writeZip(parts: ReadonlyMap<string, Uint8Array>): Uint8Array {
  const entries: Record<string, Uint8Array> = {};
  for (const [name, data] of parts) entries[name] = data;
  return zipSync(entries, { level: 6 });
}
