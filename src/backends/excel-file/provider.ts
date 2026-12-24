/**
 * The Excel-file provider (PRD §5): a tracker is a file the user picked. The
 * platform registry holds the handles; this provider only ever sees the bytes
 * seam. Nothing here prompts: the page asks for access in the click before it
 * registers the file (PRD §14.3, HLD §6.2).
 */
import { TrackerError } from "@/errors";
import type { BackendProvider } from "../types";
import { ExcelBackend } from "./backend";
import { createWorkbook } from "./create";
import { REASON_MOVED, fileProblemMessage, writeError } from "./errors";
import type { ExcelFile } from "./file";
import { inspectFile } from "./inspect";

/** The registry seam over picked files; the platform's IndexedDB registry implements it. */
export interface ExcelFileRegistry {
  /** The registered file behind an id, or undefined when it was never or no longer registered. */
  get(id: string): Promise<ExcelFile | undefined>;
  /** Forgets a file: the extension stops reading and writing it; the file itself is not changed. */
  remove(id: string): Promise<void>;
}

const NOT_OPEN = () =>
  new TrackerError("NotConfigured", "Could not open the tracker.");

/**
 * The backend's view of a file that is resolved on every use: the registry
 * entry may appear later (the page registers it in its click) or be gone
 * (§7.2: moved, renamed or deleted).
 */
function lazyFile(
  registry: ExcelFileRegistry,
  id: string,
  fallbackName: string,
): ExcelFile {
  const gone = (): TrackerError =>
    new TrackerError(
      "NotFound",
      fileProblemMessage(fallbackName, REASON_MOVED),
    );
  return {
    get name(): string {
      return fallbackName;
    },
    async read(): Promise<Uint8Array> {
      const file = await registry.get(id);
      if (file === undefined) throw gone();
      return file.read();
    },
    async write(bytes: Uint8Array): Promise<void> {
      const file = await registry.get(id);
      if (file === undefined) throw gone();
      await file.write(bytes);
    },
  };
}

/** The Excel-file backend: the tracker is the picked file itself. */
export function excelFileProvider(
  registry: ExcelFileRegistry,
): BackendProvider {
  return {
    type: "excel-file",
    build(config, opts) {
      if (!config.id) throw NOT_OPEN();
      return new ExcelBackend(
        lazyFile(registry, config.id, config.name ?? ""),
        opts?.readOnly === true
          ? { formatOnLoad: false, sortOnLoad: false }
          : undefined,
      );
    },
    async create(opts) {
      // PRD §4.3: the page picks the save location in its click, then creates into that file.
      if (opts.fileId === undefined)
        throw new TrackerError("BadRequest", "Pick where to save the tracker.");
      const file = await registry.get(opts.fileId);
      if (file === undefined) throw NOT_OPEN();
      const bytes = await createWorkbook({ statusMode: opts.statusMode });
      try {
        await file.write(bytes);
      } catch (e) {
        throw writeError(file.name, e);
      }
      return { type: "excel-file", id: opts.fileId, name: file.name };
    },
    async inspect(id) {
      const file = await registry.get(id);
      if (file === undefined) throw NOT_OPEN();
      return inspectFile(file);
    },
    async forget(id) {
      await registry.remove(id);
    },
    async hasFile(id) {
      return (await registry.get(id)) !== undefined;
    },
  };
}
