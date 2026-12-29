import type { FileHandle, FileWriter } from "@/backends/excel/file";

const error = (name: string): Error => Object.assign(new Error(name), { name });

/** A file on a disk that can lose access, fail and change behind the backend's back. */
export class FakeFile implements FileHandle {
  readonly name: string;
  bytes: Uint8Array<ArrayBuffer>;
  /** Times the content was replaced through the handle. */
  writes = 0;
  permission: PermissionState = "granted";
  /** Name of the error the next calls of each step throw. */
  fail: { read?: string; open?: string; write?: string; close?: string } = {};
  /** With `fail.close`: whether the content was put in place before the error. */
  closeReplaces = false;
  /** Runs once, just before the content is written to the swap file. */
  meanwhile: (() => void) | undefined;
  private modified = 1;

  constructor(
    bytes: Uint8Array = new Uint8Array(),
    name = "Job tracker 2026-12.xlsx",
  ) {
    this.bytes = new Uint8Array(bytes);
    this.name = name;
  }

  /** Another program saves the file. */
  change(bytes: Uint8Array): void {
    this.bytes = new Uint8Array(bytes);
    this.modified++;
  }

  async getFile(): Promise<File> {
    if (this.fail.read) throw error(this.fail.read);
    return new File([this.bytes], this.name, { lastModified: this.modified });
  }

  async createWritable(): Promise<FileWriter> {
    if (this.fail.open) throw error(this.fail.open);
    let next: Uint8Array | undefined;
    return {
      write: async (data) => {
        const run = this.meanwhile;
        this.meanwhile = undefined;
        run?.();
        if (this.fail.write) throw error(this.fail.write);
        next = new Uint8Array(data);
      },
      close: async () => {
        if (!this.fail.close || this.closeReplaces) {
          this.change(next ?? new Uint8Array());
          this.writes++;
        }
        if (this.fail.close) throw error(this.fail.close);
      },
      abort: async () => {},
    };
  }

  async queryPermission(): Promise<PermissionState> {
    return this.permission;
  }

  async requestPermission(): Promise<PermissionState> {
    return this.permission;
  }
}
