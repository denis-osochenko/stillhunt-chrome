/**
 * The tracker file as the Excel backend sees it (HLD §6.2): a name and read and
 * write access to its bytes. The platform layer wraps a
 * `FileSystemFileHandle` in this; the tests use an in-memory fake. Permission
 * questions (`queryPermission`/`requestPermission`) stay outside the seam: the
 * UI page asks in the click, the backend never prompts.
 */
export interface ExcelFile {
  /** The file's name, without any folder (the handle's `name`). */
  readonly name: string;
  read(): Promise<Uint8Array>;
  write(bytes: Uint8Array): Promise<void>;
}
