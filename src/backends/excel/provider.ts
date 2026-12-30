import { TrackerError } from "@/errors";
import type { BackendProvider } from "../types";
import { ExcelBackend } from "./backend";
import { newTrackerFile } from "./create";
import { FileStore, type FileHandle, type KnownVersion } from "./file-store";
import { inspectFile } from "./inspect";

/** Finds the handle a page stored for a file; undefined on a computer that never opened it. */
export type FindHandle = (id: string) => Promise<FileHandle | undefined>;

/** The Excel file backend: files by the id their handle is stored under. */
export function excelFileProvider(find: FindHandle): BackendProvider {
  const versions = new Map<string, KnownVersion>();
  const known = (id: string): KnownVersion => {
    const v = versions.get(id) ?? {};
    versions.set(id, v);
    return v;
  };
  const store = async (id: string): Promise<FileStore> => {
    const handle = await find(id);
    if (handle === undefined)
      throw new TrackerError(
        "FileUnknown",
        "This file was never opened on this computer.",
      );
    return new FileStore(handle, known(id));
  };
  return {
    type: "excel-file",
    build(config) {
      if (!config.id)
        throw new TrackerError("NotConfigured", "Could not open the tracker.");
      return new ExcelBackend(() => store(config.id));
    },
    async create({ statusMode, fileId }) {
      if (fileId === undefined)
        throw new TrackerError("BadRequest", "No file was chosen.");
      const file = await store(fileId);
      await file.write(await newTrackerFile(statusMode));
      return { type: "excel-file", id: fileId, name: file.name };
    },
    inspect: async (id) => inspectFile(await store(id)),
  };
}
