import type { HandleStore } from "@/backends/excel/provider";
import type { TrackerFileHandle } from "@/backends/excel/tracker-file";

/** The browser's handles as a plain map. */
export class FakeHandles implements HandleStore {
  readonly map: Map<string, TrackerFileHandle>;

  constructor(files: Record<string, TrackerFileHandle> = {}) {
    this.map = new Map(Object.entries(files));
  }

  async read(id: string): Promise<TrackerFileHandle | null> {
    return this.map.get(id) ?? null;
  }

  async rekey(from: string, to: string): Promise<void> {
    const handle = this.map.get(from);
    if (handle === undefined) return;
    this.map.set(to, handle);
    this.map.delete(from);
  }

  async keepOnly(id: string | null): Promise<void> {
    for (const k of [...this.map.keys()]) if (k !== id) this.map.delete(k);
  }
}
