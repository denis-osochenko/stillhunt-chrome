import { vi } from "vitest";
import type { ExcelFiles } from "@/backends/excel-file/types";
import type { FileServices } from "@/platform/file-pickers";
import { FakeFileHandle } from "./file-handle";

/** The handle store in memory; `pick` is what the file dialog's caller does. */
export class FakeExcelFiles implements ExcelFiles {
  readonly handles = new Map<string, FakeFileHandle>();

  pick(id: string, file: FakeFileHandle): void {
    this.handles.set(id, file);
  }

  async get(id: string): Promise<FileSystemFileHandle | null> {
    return this.handles.get(id)?.asHandle() ?? null;
  }

  async move(from: string, to: string): Promise<void> {
    const found = this.handles.get(from);
    if (!found || from === to) return;
    this.handles.set(to, found);
    this.handles.delete(from);
  }

  async keepOnly(id: string | null): Promise<void> {
    for (const key of [...this.handles.keys()])
      if (key !== id) this.handles.delete(key);
  }
}

/** The pages' file services: pickers that are closed, access that is granted. */
export function fakeFileServices(
  over: Partial<FileServices> = {},
): FileServices {
  return {
    canPick: vi.fn(() => true),
    pickNew: vi.fn(async () => null),
    pickExisting: vi.fn(async () => null),
    request: vi.fn(async () => true),
    preload: vi.fn(async () => {}),
    probe: vi.fn(async () => "none" as const),
    ...over,
  };
}
