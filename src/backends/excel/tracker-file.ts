/** The tracker's file behind its handle: reading, replacing it whole, and what went wrong (excel LLD §5, §9.2). */
import { TrackerError } from "@/errors";
import { fileProblem, noAccess } from "./problem";

/**
 * The four methods PRD §14.3 allows, the name, and the comparison of two handles, which reads
 * nothing; a handle without it is compared by name.
 */
export type TrackerFileHandle = Pick<
  FileSystemFileHandle,
  | "name"
  | "getFile"
  | "createWritable"
  | "queryPermission"
  | "requestPermission"
> &
  Partial<Pick<FileSystemFileHandle, "isSameEntry">>;

export interface FileStamp {
  lastModified: number;
  size: number;
}

export type Sleep = (ms: number) => Promise<void>;

/** Another program may be in the middle of writing: how long to wait before the one retry. */
export const RETRY_MS = 200;

const BUSY = ["NoModificationAllowedError", "InvalidStateError", "AbortError"];
const nameOf = (e: unknown): string =>
  typeof e === "object" && e !== null
    ? String((e as { name?: unknown }).name)
    : "";
const keyOf = (s: FileStamp): string => `${s.lastModified}:${s.size}`;
const stampOf = ({ lastModified, size }: File): FileStamp => ({
  lastModified,
  size,
});

/** The most polls between two tries after a save that only writing can test. */
const MAX_WAIT = 64;

const canEnd = ({ file }: TrackerError): boolean =>
  file?.reason === "locked" || file?.reason === "notWritable";

export class TrackerFile {
  /** What `probe` answers while nothing happened since the last read or save. */
  private key: string | undefined;
  /**
   * What another program, a write protection or a full disk blocked. That changes neither time
   * nor size, so `changed` has to find out by itself when it has ended.
   */
  private blocked: "read" | "open" | "save" | undefined;
  private wait = 0;
  private nextWait = 2;

  constructor(
    private readonly handle: TrackerFileHandle,
    private readonly sleep: Sleep,
  ) {}

  get name(): string {
    return this.handle.name;
  }

  async read(mode: "read" | "readwrite" = "readwrite"): Promise<{
    bytes: Uint8Array<ArrayBuffer>;
    stamp: FileStamp;
    name: string;
  }> {
    try {
      await this.allowed(mode);
      const file = await this.content().catch(async (e: unknown) => {
        if (nameOf(e) !== "NotReadableError") throw e;
        await this.sleep(RETRY_MS);
        return this.content();
      });
      this.key = keyOf(file.stamp);
      this.blocked = undefined;
      return { ...file, name: this.name };
    } catch (e) {
      this.key = await this.probe(mode);
      const problem = await this.problem(e, "read", mode);
      this.blocked = canEnd(problem) ? "read" : undefined;
      throw problem;
    }
  }

  private async content(): Promise<{
    bytes: Uint8Array<ArrayBuffer>;
    stamp: FileStamp;
  }> {
    const file = await this.handle.getFile();
    return {
      bytes: new Uint8Array(await file.arrayBuffer()),
      stamp: stampOf(file),
    };
  }

  /** false: the file is not the one `expected` describes; nothing was written. */
  async replace(bytes: Uint8Array, expected: FileStamp): Promise<boolean> {
    let out: FileSystemWritableFileStream | undefined;
    try {
      out = await this.handle.createWritable();
      await out.write(bytes as Uint8Array<ArrayBuffer>);
      if (!(await this.still(expected))) {
        await out.abort();
        return false;
      }
      await out.close();
    } catch (e) {
      // The key stays the one of the file that was read: it is still there, unless something else happened.
      await out?.abort().catch(() => undefined);
      const problem = await this.problem(e, "write", "readwrite");
      if (canEnd(problem)) this.block(out ? "save" : "open");
      throw problem;
    }
    this.nextWait = 2;
    // Our own save is not a change; when the file is gone again, the next poll finds that.
    this.key = await this.probe();
    return true;
  }

  /** `close` would create a deleted file anew, and `createWritable` does not mind: this look decides. */
  private async still(expected: FileStamp): Promise<boolean> {
    try {
      return keyOf(await this.handle.getFile()) === keyOf(expected);
    } catch (e) {
      if (nameOf(e) === "NotFoundError") return false;
      throw e;
    }
  }

  /** Whether the file or the access to it differs from the last read or save; true when there was none. */
  async changed(): Promise<boolean> {
    if ((await this.probe()) !== this.key) return true;
    return this.blocked !== undefined && this.released();
  }

  private block(what: "open" | "save"): void {
    this.blocked = what;
    if (what !== "save") return;
    this.wait = this.nextWait;
    this.nextWait = Math.min(this.nextWait * 2, MAX_WAIT);
  }

  /** Tries the blocked step without changing the file. */
  private async released(): Promise<boolean> {
    // Only a real save shows whether one can be finished: let a read try, less and less often.
    if (this.blocked === "save") return --this.wait <= 0;
    try {
      if (this.blocked === "read") await this.content();
      else await (await this.handle.createWritable()).abort();
      return true;
    } catch {
      return false;
    }
  }

  /** The state of the file without opening its content: time and size, or what stops us. */
  private async probe(
    mode: "read" | "readwrite" = "readwrite",
  ): Promise<string> {
    try {
      await this.allowed(mode);
      return keyOf(stampOf(await this.handle.getFile()));
    } catch (e) {
      const { code, file } = await this.problem(e, "read", mode);
      return `${code}:${file?.reason ?? ""}`;
    }
  }

  private async allowed(mode: "read" | "readwrite"): Promise<void> {
    if ((await this.handle.queryPermission({ mode })) !== "granted")
      throw noAccess(this.name);
  }

  private async problem(
    e: unknown,
    doing: "read" | "write",
    mode: "read" | "readwrite",
  ): Promise<TrackerError> {
    if (e instanceof TrackerError) return e;
    const name = nameOf(e);
    if (name === "NotAllowedError" || name === "SecurityError") {
      const state = await this.handle
        .queryPermission({ mode })
        .catch(() => "denied");
      return state === "granted"
        ? fileProblem(this.name, "notWritable")
        : noAccess(this.name);
    }
    if (doing === "read")
      return fileProblem(
        this.name,
        name === "NotFoundError" ? "missing" : "locked",
      );
    return fileProblem(
      this.name,
      BUSY.includes(name) ? "locked" : "notWritable",
    );
  }
}
