import type { BackendProvider } from "@/backends/types";
import { ExcelBackend } from "./backend";
import { newTracker } from "./create";
import { TrackerFile, type FileHandles } from "./file";
import { inspectFile } from "./inspect";

/** The Excel backend: `.xlsx` files on this computer, reached through the handles the pages keep. */
export function excelProvider(handles: FileHandles): BackendProvider {
  return {
    type: "excel",
    local: true,
    build: (config, opts) =>
      new ExcelBackend(
        new TrackerFile(handles, config.id, config.name),
        opts?.readOnly === true ? { formatOnLoad: false } : undefined,
      ),
    async create({ title, statusMode, fileId = "" }) {
      const file = new TrackerFile(handles, fileId, title);
      // The user chose this place in the save dialog, which has already emptied a file that was there.
      await file.replace(await newTracker(statusMode), null);
      return { type: "excel", id: fileId, name: await file.name() };
    },
    inspect: (id) => inspectFile(new TrackerFile(handles, id)),
    release: (id) => handles.keepOnly(id),
  };
}
