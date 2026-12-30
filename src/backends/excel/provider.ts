import { TrackerError } from "@/errors";
import type { BackendProvider } from "../types";
import { ExcelBackend } from "./backend";
import { fileProblem, notHere } from "./problem";
import { newTrackerBytes } from "./template";
import {
  TrackerFile,
  type Sleep,
  type TrackerFileHandle,
} from "./tracker-file";

/** What the provider needs from the platform. */
export interface HandleStore {
  read(id: string): Promise<TrackerFileHandle | null>;
  rekey(from: string, to: string): Promise<void>;
  keepOnly(id: string | null): Promise<void>;
}

export interface ExcelProviderDeps {
  handles: HandleStore;
  now?: () => Date;
  sleep?: Sleep;
}

/** Excel files behind the handles this browser holds: one `TrackerFile` per id, which knows its last read. */
export function excelProvider(
  deps: ExcelProviderDeps,
): Required<Omit<BackendProvider, "canEdit" | "moveToFolder">> {
  const { handles } = deps;
  const now = deps.now ?? (() => new Date());
  const sleep =
    deps.sleep ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
  const files = new Map<string, TrackerFile>();
  /** Ids a read found without a handle: nothing changes about them until a file is opened. */
  const absent = new Set<string>();

  const fileOf = async (id: string): Promise<TrackerFile | null> => {
    const known = files.get(id);
    if (known) return known;
    const handle = await handles.read(id);
    if (handle === null) return null;
    const file = new TrackerFile(handle, sleep);
    files.set(id, file);
    absent.delete(id);
    return file;
  };
  const opener = (id: string, name: string) => async () => {
    const file = await fileOf(id);
    if (file) return file;
    absent.add(id);
    throw notHere(name);
  };
  const backend = (id: string, name = "") =>
    new ExcelBackend(opener(id, name), { now, sleep });

  return {
    type: "excel",
    queued: false,
    build(config) {
      if (!config.id)
        throw new TrackerError("NotConfigured", "Could not open the tracker.");
      return backend(config.id, config.name);
    },
    async create({ title, statusMode, fileId }) {
      if (!fileId)
        throw new TrackerError("SchemaInvalid", "No file was picked.");
      const file = await opener(fileId, title)();
      // The dialog has already asked whether to replace a file with that name.
      const { stamp } = await file.read();
      if (
        !(await file.replace(await newTrackerBytes(statusMode, now()), stamp))
      )
        throw fileProblem(file.name, "locked");
      return { type: "excel", id: fileId, name: file.name };
    },
    inspect: (id) => backend(id).inspect(),
    async changed(id) {
      const file = await fileOf(id);
      return file === null ? !absent.has(id) : file.changed();
    },
    async sameFile(id, other) {
      const [a, b] = await Promise.all([handles.read(id), handles.read(other)]);
      if (!a?.isSameEntry || !b) return undefined;
      // It looks at the paths only, so it needs no access.
      return a.isSameEntry(b as FileSystemFileHandle).catch(() => undefined);
    },
    async rekey(from, to) {
      await handles.rekey(from, to);
      files.delete(from);
      files.delete(to);
      absent.delete(to);
    },
    async keepOnly(id) {
      await handles.keepOnly(id);
      for (const known of [...files.keys()])
        if (known !== id) files.delete(known);
    },
  };
}
