// The "excel-file" provider: a tracker is a file handle kept in this browser.
import type { BackendConfig, BackendProvider } from "../types";
import { analyze, ExcelBackend } from "./backend";
import { FileStore } from "./file-store";
import { inspectWorkbook } from "./inspect";
import { newWorkbook } from "./template";
import type { ExcelFiles } from "./types";
import { fileProblem, TrackerError } from "@/errors";

const TYPE = "excel-file";

export function excelFileProvider(files: ExcelFiles): BackendProvider {
  const store = (id: string, name: string) =>
    new FileStore(() => files.get(id), name);
  const picked = async (id: string): Promise<FileSystemFileHandle> => {
    const handle = await files.get(id);
    if (!handle)
      throw new TrackerError("FileNotHere", "The file is not on this computer");
    return handle;
  };

  return {
    type: TYPE,
    local: true,
    build(config) {
      const name = config.name ?? "";
      return new ExcelBackend(store(config.id, name), { fileName: name });
    },
    async create({ fileId, statusMode }) {
      if (fileId === undefined)
        throw new TrackerError("BadRequest", "No file was picked.");
      const { name } = await picked(fileId);
      await store(fileId, name).writeNew(await newWorkbook(statusMode));
      return { type: TYPE, id: fileId, name };
    },
    async inspect(id) {
      const { name } = await picked(id);
      if (!/\.xlsx$/i.test(name))
        throw fileProblem({ reason: "not-readable" }, name);
      const file = store(id, name);
      // Reading needs no question; change access is asked once the file is known to be usable.
      const { workbook } = await file.read("read");
      return file.describe(() => {
        analyze(workbook);
        return inspectWorkbook(workbook);
      });
    },
    async canEdit() {
      return true;
    },
    async adopt(chosen, current, keepId): Promise<BackendConfig> {
      const handle = await files.get(chosen.id);
      const named = handle ? { ...chosen, name: handle.name } : chosen;
      // The same file under the same name keeps the tracker's id, so another computer goes on working.
      if (
        !keepId ||
        current?.type !== TYPE ||
        current.name !== named.name ||
        !handle
      )
        return named;
      await files.move(chosen.id, current.id);
      return { ...named, id: current.id };
    },
    async release(keep) {
      await files.keepOnly(keep?.type === TYPE ? keep.id : null);
    },
  };
}
