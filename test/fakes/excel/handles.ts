/** An in-memory `HandleStore`. */
import type { HandleStore } from "@/backends/excel/file";

export class FakeHandles implements HandleStore {
  readonly map = new Map<string, FileSystemFileHandle>();

  async get(id: string): Promise<FileSystemFileHandle | null> {
    return this.map.get(id) ?? null;
  }
  async put(id: string, handle: FileSystemFileHandle): Promise<void> {
    this.map.set(id, handle);
  }
  async remove(id: string): Promise<void> {
    this.map.delete(id);
  }
  async keepOnly(id: string | null): Promise<void> {
    for (const key of this.map.keys()) if (key !== id) this.map.delete(key);
  }
}
