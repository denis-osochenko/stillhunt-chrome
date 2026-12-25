import { MemoryBackend } from "@/backends/memory";
import type { LoadResult, TrackerBackend } from "@/backends/types";
import { TrackerError, type TrackerErrorCode } from "@/errors";
import type { LocalDate } from "@/tracker/types";

/**
 * A file-like fake for service tests (excel HLD §6): a MemoryBackend with a
 * stamp that outside writers move, a count of reads, a log of the writes that
 * landed, and switches that make reads or writes fail with a given code.
 */
export class StampedBackend implements TrackerBackend {
  /** The file's state now. `touch()` moves it, as another writer would. */
  stamp = "s1";
  /** Load calls, failed ones included: every time the file was read. */
  reads = 0;
  /** Each write that landed, in order (`insertRow Acme`, `ensureFormatting`, ...). */
  readonly writes: string[] = [];
  private readonly memory: MemoryBackend;
  private version = 1;
  private seen: string | undefined;
  private writeFailure: TrackerErrorCode | undefined;
  private readFailure: TrackerErrorCode | undefined;

  private constructor(opts?: { today?: () => LocalDate }) {
    this.memory = new MemoryBackend(undefined, opts);
  }

  /** A file that already has its schema; the schema is not logged as a write. */
  static async create(opts?: {
    today?: () => LocalDate;
  }): Promise<StampedBackend> {
    const backend = new StampedBackend(opts);
    await backend.memory.ensureSchema();
    return backend;
  }

  /** Another writer changed the file. */
  touch(): void {
    this.version += 1;
    this.stamp = `s${this.version}`;
  }

  /** Every write fails with `code` until called without one. */
  failWrite(code?: TrackerErrorCode): void {
    this.writeFailure = code;
  }

  /** Every read (load and currentStamp) fails with `code` until called without one. */
  failRead(code?: TrackerErrorCode): void {
    this.readFailure = code;
  }

  async currentStamp(): Promise<string> {
    this.failOn(this.readFailure);
    return this.stamp;
  }

  lastStamp(): string | undefined {
    return this.seen;
  }

  async load(): Promise<LoadResult> {
    this.reads += 1;
    this.failOn(this.readFailure);
    const result = await this.memory.load();
    this.seen = this.stamp;
    return result;
  }

  insertRow(fields: Parameters<TrackerBackend["insertRow"]>[0]) {
    return this.change(`insertRow ${fields.company}`, () =>
      this.memory.insertRow(fields),
    );
  }

  setStatus(...args: Parameters<TrackerBackend["setStatus"]>) {
    return this.change(`setStatus ${args[1]}`, () =>
      this.memory.setStatus(...args),
    );
  }

  updateCells(...args: Parameters<TrackerBackend["updateCells"]>) {
    return this.change("updateCells", () => this.memory.updateCells(...args));
  }

  undoStatus(...args: Parameters<TrackerBackend["undoStatus"]>) {
    return this.change("undoStatus", () => this.memory.undoStatus(...args));
  }

  ensureSchema() {
    return this.change("ensureSchema", () => this.memory.ensureSchema());
  }

  ensureFormatting() {
    return this.change("ensureFormatting", () =>
      this.memory.ensureFormatting(),
    );
  }

  setStatusMode(...args: Parameters<TrackerBackend["setStatusMode"]>) {
    return this.change("setStatusMode", () =>
      this.memory.setStatusMode(...args),
    );
  }

  addLabels(...args: Parameters<TrackerBackend["addLabels"]>) {
    return this.change("addLabels", () => this.memory.addLabels(...args));
  }

  setSetting(...args: Parameters<TrackerBackend["setSetting"]>) {
    return this.change(`setSetting ${args[0]}`, () =>
      this.memory.setSetting(...args),
    );
  }

  private failOn(code: TrackerErrorCode | undefined): void {
    if (code !== undefined) throw new TrackerError(code, `Simulated ${code}`);
  }

  /** A write: fails when switched, otherwise lands, logs, and moves the file's stamp. */
  private async change<T>(label: string, run: () => Promise<T>): Promise<T> {
    this.failOn(this.writeFailure);
    const result = await run();
    this.writes.push(label);
    this.touch();
    this.seen = this.stamp;
    return result;
  }
}
