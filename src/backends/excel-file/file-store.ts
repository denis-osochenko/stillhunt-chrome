// The one read-check-write path for the tracker's file, and the reasons a file
// fails (excel LLD §3.3, §6.2). Only this file calls getFile or createWritable.
import { openWorkbook, type Workbook } from "../ooxml/workbook";
import { PRODUCT_NAME } from "@/config";
import { fileProblem, TrackerError, type FileReason } from "@/errors";

export type AccessMode = "read" | "readwrite";

/** The permission methods, which the DOM types do not list. */
interface Permissioned {
  queryPermission(opts: { mode: AccessMode }): Promise<PermissionState>;
}

interface Read {
  handle: FileSystemFileHandle;
  workbook: Workbook;
  lastModified: number;
  size: number;
}

export const stampOf = (f: { lastModified: number; size: number }): string =>
  `${f.lastModified}:${f.size}`;

const TRIES = 3;
const errorName = (e: unknown): string =>
  e instanceof Object ? String((e as { name?: unknown }).name) : "";

const same = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i]);

export class FileStore {
  private kept: { bytes: Uint8Array; workbook: Workbook } | undefined;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(
    private readonly handle: () => Promise<FileSystemFileHandle | null>,
    private readonly name: string,
    deps?: { sleep?(ms: number): Promise<void> },
  ) {
    this.sleep =
      deps?.sleep ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
  }

  private problem(reason: FileReason): TrackerError {
    return fileProblem({ reason }, this.name);
  }

  private noAccess(): TrackerError {
    return new TrackerError(
      "FileAccess",
      `${PRODUCT_NAME} has no access to “${this.name}”`,
    );
  }

  private async granted(
    handle: FileSystemFileHandle,
    mode: AccessMode,
  ): Promise<boolean> {
    const asked = handle as unknown as Permissioned;
    return (await asked.queryPermission({ mode })) === "granted";
  }

  private async open(mode: AccessMode): Promise<FileSystemFileHandle> {
    const handle = await this.handle();
    if (!handle)
      throw new TrackerError(
        "FileNotHere",
        `“${this.name}” is not on this computer`,
      );
    if (!(await this.granted(handle, mode))) throw this.noAccess();
    return handle;
  }

  private async readError(
    e: unknown,
    handle: FileSystemFileHandle,
    mode: AccessMode,
  ): Promise<TrackerError> {
    const name = errorName(e);
    if (name === "NotFoundError") return this.problem("missing");
    if (name === "NotAllowedError" && !(await this.granted(handle, mode)))
      return this.noAccess();
    return this.problem("busy");
  }

  private async writeError(
    e: unknown,
    handle: FileSystemFileHandle,
  ): Promise<TrackerError> {
    const name = errorName(e);
    if (name === "NotFoundError") return this.problem("missing");
    if (name === "NoModificationAllowedError") return this.problem("busy");
    if (
      name === "NotAllowedError" &&
      !(await this.granted(handle, "readwrite"))
    )
      return this.noAccess();
    return this.problem("not-writable");
  }

  private async bytes(
    handle: FileSystemFileHandle,
    mode: AccessMode,
  ): Promise<{ bytes: Uint8Array; lastModified: number; size: number }> {
    for (let attempt = 1; ; attempt++) {
      try {
        const file = await handle.getFile();
        const bytes = new Uint8Array(await file.arrayBuffer());
        return { bytes, lastModified: file.lastModified, size: file.size };
      } catch (e) {
        // A File taken before another program's save fails this way once.
        if (errorName(e) !== "NotReadableError" || attempt === TRIES)
          throw await this.readError(e, handle, mode);
        await this.sleep(100);
      }
    }
  }

  /** Runs `fn` on a workbook of this file, naming the file in its format errors. */
  describe<T>(fn: () => T): T {
    try {
      return fn();
    } catch (e) {
      throw this.named(e);
    }
  }

  /** A format error of the engine, said of this file. */
  private named(e: unknown): unknown {
    return e instanceof TrackerError && e.file
      ? fileProblem(e.file, this.name)
      : e;
  }

  private async fresh(mode: AccessMode): Promise<Read> {
    const handle = await this.open(mode);
    const { bytes, lastModified, size } = await this.bytes(handle, mode);
    if (!this.kept || !same(this.kept.bytes, bytes)) {
      this.kept = undefined;
      try {
        this.kept = { bytes, workbook: await openWorkbook(bytes) };
      } catch (e) {
        throw this.named(e);
      }
    }
    return { handle, workbook: this.kept.workbook, lastModified, size };
  }

  /** `mode` is the access asked for: "read" for a preview. */
  async read(
    mode: AccessMode = "readwrite",
  ): Promise<{ workbook: Workbook; stamp: string }> {
    const read = await this.fresh(mode);
    return { workbook: read.workbook, stamp: stampOf(read) };
  }

  /**
   * Writes all or nothing: `close` replaces the file. `unchanged` is asked
   * last; nothing that can throw stands between its answer and `close`.
   */
  private async replace(
    handle: FileSystemFileHandle,
    bytes: Uint8Array,
    unchanged: () => Promise<boolean>,
  ): Promise<boolean> {
    let writable: FileSystemWritableFileStream | undefined;
    try {
      writable = await handle.createWritable();
      await writable.write(bytes as Uint8Array<ArrayBuffer>);
      if (!(await unchanged())) {
        await writable.abort().catch(() => {});
        return false;
      }
      await writable.close();
      return true;
    } catch (e) {
      await writable?.abort().catch(() => {});
      if (e instanceof TrackerError) throw e;
      throw await this.writeError(e, handle);
    }
  }

  /**
   * Runs `plan` on a fresh read and saves what it returns; `workbook: null`
   * writes nothing. Repeats when the file changed meanwhile. `plan` is pure.
   */
  async update<T>(
    plan: (wb: Workbook) => { workbook: Workbook | null; result: T },
  ): Promise<T> {
    for (let attempt = 0; attempt < TRIES; attempt++) {
      const read = await this.fresh("readwrite");
      let bytes: Uint8Array;
      let planned: { workbook: Workbook | null; result: T };
      try {
        planned = plan(read.workbook);
        if (!planned.workbook) return planned.result;
        bytes = await planned.workbook.toBytes();
      } catch (e) {
        throw this.named(e);
      }
      const written = await this.replace(read.handle, bytes, async () => {
        let now: File;
        try {
          now = await read.handle.getFile();
        } catch (e) {
          throw await this.readError(e, read.handle, "readwrite");
        }
        return stampOf(now) === stampOf(read);
      });
      if (!written) continue;
      this.kept = { bytes, workbook: planned.workbook };
      return planned.result;
    }
    throw this.problem("busy");
  }

  async writeNew(bytes: Uint8Array): Promise<void> {
    const handle = await this.open("readwrite");
    await this.replace(handle, bytes, async () => true);
  }
}
