import { describe, expect, it } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";
import { FakeFile } from "@@/test/helpers/file-handle";
import { asFileProblem, FileStore, refusal } from "./file-store";
import { WorkbookError } from "./ooxml/errors";

const bytes = (text: string): Uint8Array<ArrayBuffer> =>
  new TextEncoder().encode(text);
const make = () => {
  const file = new FakeFile("a.xlsx", bytes("one"));
  return { file, store: new FileStore(file, {}, async () => {}) };
};
const failure = async (p: Promise<unknown>): Promise<string> =>
  p.then(
    () => "none",
    (e: unknown) =>
      e instanceof TrackerError ? `${e.code}: ${e.message}` : String(e),
  );

describe("FileStore", () => {
  it("replaces the file it read", async () => {
    const { file, store } = make();
    const before = await store.read();
    expect(await store.replace(before, bytes("two"))).toBe(true);
    expect(new TextDecoder().decode(file.bytes)).toBe("two");
  });

  it("does not replace a file that changed since", async () => {
    const { file, store } = make();
    const before = await store.read();
    file.set(bytes("other"));
    expect(await store.replace(before, bytes("two"))).toBe(false);
    expect(file.writes).toBe(0);
  });

  it("goes by the content when only the date changed", async () => {
    const { file, store } = make();
    const before = await store.read();
    file.set(bytes("one"));
    expect(await store.replace(before, bytes("two"))).toBe(true);
  });

  it("waits out a program that is just saving", async () => {
    const { file, store } = make();
    file.failNext("read", "NotReadableError");
    file.failNext("read", "NotReadableError");
    expect((await store.read()).bytes).toEqual(bytes("one"));
  });

  it.each(["NotFoundError", "NotReadableError"])(
    "does not call a file lost while a program swaps in a new one (%s)",
    async (name) => {
      const { file, store } = make();
      file.failNext("read", name);
      expect((await store.read()).bytes).toEqual(bytes("one"));
      const { version } = await store.read();
      file.set(bytes("one"));
      file.failNext("read", name);
      expect(await store.version()).toBe(version);
    },
  );

  it.each([
    ["NotFoundError", "it was moved, renamed or deleted"],
    ["NotReadableError", "another program is using it"],
    ["UnknownError", "another program is using it"],
  ])("a read that fails with %s says why", async (name, reason) => {
    const { file, store } = make();
    for (let i = 0; i < 3; i++) file.failNext("read", name);
    expect(await failure(store.read())).toBe(`FileProblem: ${reason}`);
  });

  it.each([
    ["NotFoundError", "it was moved, renamed or deleted"],
    ["NoModificationAllowedError", "another program is using it"],
    ["NotAllowedError", "it can't be changed"],
    ["QuotaExceededError", "it can't be changed"],
  ])("a write that fails with %s leaves the file", async (name, reason) => {
    for (const on of ["write", "close"] as const) {
      const { file, store } = make();
      file.failNext(on, name);
      expect(await failure(store.write(bytes("two")))).toBe(
        `FileProblem: ${reason}`,
      );
      expect(file.bytes).toEqual(bytes("one"));
    }
  });

  it("asks for access before it touches the file", async () => {
    const { file, store } = make();
    file.permission.readwrite = "prompt";
    for (const p of [store.read(), store.version(), store.write(bytes("two"))])
      expect(await failure(p)).toMatch(/^FileAccess/);
    expect(file.reads).toBe(0);
    expect((await store.read("read")).bytes).toEqual(bytes("one"));
  });

  it("tells access lost during a write from a file that can't be changed", async () => {
    const { file, store } = make();
    file.failNext("write", "NotAllowedError");
    const write = store.write(bytes("two"));
    file.permission.readwrite = "prompt";
    expect(await failure(write)).toMatch(/^FileAccess/);
  });
});

describe("messages about the content", () => {
  it("name the reason for a connected file", () => {
    const text = (e: unknown) => (asFileProblem(e) as Error).message;
    expect(text(new WorkbookError("content", "macros"))).toBe(
      `it contains macros, which ${PRODUCT_NAME} can't keep safely`,
    );
    expect(text(new WorkbookError("password", ""))).toBe(
      "it isn't a readable Excel file",
    );
    const other = new Error("x");
    expect(asFileProblem(other)).toBe(other);
  });

  it("refuse a picked file in the words of the PRD", () => {
    const text = (e: unknown) => (refusal("a.xlsx", e) as Error).message;
    expect(text(new WorkbookError("password", ""))).toBe(
      `“a.xlsx” has a password, so ${PRODUCT_NAME} can't read it. Remove the password in Excel, or pick another file.`,
    );
    expect(text(new WorkbookError("unreadable", ""))).toBe(
      `“a.xlsx” isn't an Excel file ${PRODUCT_NAME} can read. In Excel, save it as .xlsx and try again.`,
    );
    expect(text(new WorkbookError("content", "macros"))).toBe(
      `“a.xlsx” contains macros, which ${PRODUCT_NAME} can't keep safely. Pick another file, or create a new tracker.`,
    );
    expect(text(new TrackerError("FileAccess", "no"))).toBe("no");
  });
});
