import { TrackerError } from "@/errors";
import type { BackendProvider } from "@/backends/types";
import { ExcelBackend } from "./backend";
import { xlsxCodec, type ExcelCodec } from "./codec";
import { fileProblem, handleFile, hasAccess, type TrackerFile } from "./file";
import { previewDocument } from "./inspect";
import { seedDocument } from "./seed";
import { adoptTrackerId } from "./tracker-id";

/** The browser's store of file handles, by tracker id (platform/file-handles.ts). */
export interface FileHandleStore {
  load(id: string): Promise<FileSystemFileHandle | null>;
  delete(id: string): Promise<void>;
}

/** The provider with the methods an Excel tracker always has. */
export type ExcelProvider = BackendProvider &
  Required<
    Pick<BackendProvider, "provision" | "canEdit" | "forget" | "keepable">
  >;

/**
 * The Excel backend behind the provider interface. The handle store is
 * injected: backends cannot import the platform layer.
 */
export function excelProvider(deps: {
  handles: FileHandleStore;
  codec?: ExcelCodec;
}): ExcelProvider {
  const codec = deps.codec ?? xlsxCodec;
  const handleOf = async (id: string): Promise<FileSystemFileHandle> => {
    const handle = await deps.handles.load(id);
    if (handle === null) throw fileProblem("FileMissing");
    return handle;
  };
  /**
   * The file behind a tracker id. Looked up at each use, not at build: build
   * is synchronous and the store is not. A lost handle fails the first use
   * with FileMissing.
   */
  const fileOf = (id: string, name: string): TrackerFile => ({
    name,
    read: async () => handleFile(await handleOf(id)).read(),
    write: async (bytes) => handleFile(await handleOf(id)).write(bytes),
  });
  /** The tidy of the file, in memory: throws FileUnsupported when the codec cannot keep it (excel PRD §4.4). */
  const keepableOf = (id: string, name: string): Promise<void> =>
    new ExcelBackend(fileOf(id, name), { codec }).checkKeepable();
  return {
    type: "excel",
    build(config, opts) {
      if (!config.id)
        throw new TrackerError("NotConfigured", "Could not open the tracker.");
      return new ExcelBackend(fileOf(config.id, config.name ?? ""), {
        readOnly: opts?.readOnly === true,
        codec,
        trackerId: config.id,
      });
    },
    // An Excel tracker is made in a file the user saves: see provision.
    create: () =>
      Promise.reject(
        new TrackerError(
          "BadRequest",
          "Create an Excel tracker from a saved file.",
        ),
      ),
    provision(config, opts) {
      const bytes = codec.createWorkbook(
        adoptTrackerId(seedDocument(opts.statusMode), config.id),
      );
      return fileOf(config.id, config.name ?? "").write(bytes);
    },
    async inspect(id) {
      const handle = await handleOf(id);
      await keepableOf(id, handle.name);
      const wb = codec.readWorkbook(await handleFile(handle).read());
      return previewDocument(wb.doc, wb.mainTab, await hasAccess(handle));
    },
    keepable: (id) => keepableOf(id, ""),
    async canEdit(id) {
      return hasAccess(await handleOf(id));
    },
    async forget(id) {
      await deps.handles.delete(id);
    },
  };
}
