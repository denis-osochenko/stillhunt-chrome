/** The real service over a real Excel provider; only the disk and Chrome's storage are fakes. */
import type { FileHandle } from "@/backends/excel/local-file";
import { excelProvider, type FileHandles } from "@/backends/excel/provider";
import type { BackendProvider } from "@/backends/types";
import { createBackendFactory } from "@/service/backend-factory";
import { TrackerService } from "@/service/tracker-service";
import type { FakeDisk } from "../fakes/excel/file-handle";

/** The stored handles of one computer. */
export function memoryHandles<T = FileHandle>(
  start: Record<string, T> = {},
): FileHandles<T extends FileHandle ? T : never> & { ids(): string[] } {
  const map = new Map(Object.entries(start));
  return {
    get: async (id: string) => map.get(id),
    put: async (id: string, h: T) => void map.set(id, h),
    keepOnly: async (keep: string | null) => {
      for (const id of [...map.keys()]) if (id !== keep) map.delete(id);
    },
    ids: () => [...map.keys()],
  } as FileHandles<T extends FileHandle ? T : never> & { ids(): string[] };
}

/** A computer whose user has chosen `files` (id → disk). */
export function excelService(
  files: Record<string, FakeDisk>,
  opts: { now?: () => number; others?: BackendProvider[] } = {},
) {
  const handles = memoryHandles<FileHandle>(
    Object.fromEntries(Object.entries(files).map(([k, d]) => [k, d.handle])),
  );
  const service = new TrackerService({
    backends: createBackendFactory({
      providers: [excelProvider(handles), ...(opts.others ?? [])],
    }),
    now: opts.now ?? (() => 1000),
  });
  return { service, handles };
}
