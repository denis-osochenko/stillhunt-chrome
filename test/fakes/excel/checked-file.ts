import { expect } from "vitest";
import { checkXlsx } from "@@/test/helpers/check-xlsx";
import { FakeFile } from "./fake-file";

/** Every save is checked by the independent reader. */
export class CheckedFile extends FakeFile {
  override change(bytes: Uint8Array | null): void {
    super.change(bytes);
    if (bytes) expect(checkXlsx(bytes)).toEqual([]);
  }
}
