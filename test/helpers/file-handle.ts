import type { HandleStore, LocalFileHandle } from "@/platform/local-file";

/** An in-memory HandleStore. */
export function memoryHandles(
  start: Record<string, LocalFileHandle> = {},
): HandleStore & { map: Map<string, LocalFileHandle> } {
  const map = new Map(Object.entries(start));
  return {
    map,
    get: async (id) => map.get(id),
    put: async (id, handle) => void map.set(id, handle),
    keepOnly: async (id) => {
      for (const k of [...map.keys()]) if (k !== id) map.delete(k);
    },
  };
}
