import { describe, expect, it, vi } from "vitest";
import { FakeFileHandle } from "@@/test/fakes/excel/file-handle";
import { miniXlsx, readParts, sheetXml } from "@@/test/helpers/workbook";
import type { Workbook } from "../ooxml/workbook";
import { FileStore } from "./file-store";

const book = (value: string) =>
  miniXlsx({ sheets: { S: sheetXml([[value]]) } });

function setup(bytes = book("one")) {
  const file = new FakeFileHandle("Jobs.xlsx", bytes);
  const sleep = vi.fn(async () => {});
  const store = new FileStore(async () => file.asHandle(), "Jobs.xlsx", {
    sleep,
  });
  return { file, store, sleep };
}

const set = (value: string) => (wb: Workbook) => {
  const next = wb.copy();
  next.sheet("S").setCell(2, 0, value);
  return { workbook: next, result: value };
};
const cells = (file: FakeFileHandle) =>
  readParts(file.bytes)["xl/worksheets/sheet1.xml"] as string;

/** A failed write leaves the bytes as they were and aborts what it opened. */
async function failsCleanly(
  file: FakeFileHandle,
  run: Promise<unknown>,
  expected: object,
) {
  const before = file.bytes.slice();
  await expect(run).rejects.toMatchObject(expected);
  expect(file.bytes).toEqual(before);
  expect(file.writables.closed).toBe(0);
  expect(file.writables.aborted).toBe(file.writables.opened);
}

const problem = (reason: string) => ({
  code: "FileProblem",
  file: { reason },
});

describe("file store", () => {
  it("reads, saves and reads back", async () => {
    const { file, store } = setup();
    const first = await store.read();
    expect(first.stamp).toBe(`1000:${file.bytes.length}`);
    expect(await store.update(set("two"))).toBe("two");
    expect(cells(file)).toContain(">two<");
    expect(file.writables).toEqual({ opened: 1, aborted: 0, closed: 1 });
    expect((await store.read()).stamp).toBe(`2000:${file.bytes.length}`);
  });

  it("reuses the parsed workbook while the bytes are equal", async () => {
    const { file, store } = setup();
    const first = (await store.read()).workbook;
    file.lastModified += 1;
    expect((await store.read()).workbook).toBe(first);
    file.change(book("other"));
    expect((await store.read()).workbook).not.toBe(first);
  });

  it("writes nothing for a plan without a workbook", async () => {
    const { file, store } = setup();
    await store.update(() => ({ workbook: null, result: 1 }));
    expect(file.writables.opened).toBe(0);
  });

  it("says when no handle is stored", async () => {
    const store = new FileStore(async () => null, "Jobs.xlsx");
    await expect(store.read()).rejects.toMatchObject({ code: "FileNotHere" });
  });

  it.each(["prompt", "denied"] as const)(
    "says access is withdrawn when permission is %s, and touches nothing",
    async (permission) => {
      const { file, store } = setup();
      file.permission = permission;
      await failsCleanly(file, store.update(set("x")), { code: "FileAccess" });
      expect(file.calls).toEqual(["queryPermission:readwrite"]);
    },
  );

  it("asks for read access only for a preview", async () => {
    const { file, store } = setup();
    await store.read("read");
    expect(file.calls[0]).toBe("queryPermission:read");
  });

  it.each([
    ["getFile", "NotFoundError", "missing"],
    ["read", "NotFoundError", "missing"],
    ["getFile", "NotAllowedError", "busy"],
    ["getFile", "SecurityError", "busy"],
    ["createWritable", "NotFoundError", "missing"],
    ["createWritable", "NoModificationAllowedError", "busy"],
    ["createWritable", "NotAllowedError", "not-writable"],
    ["write", "QuotaExceededError", "not-writable"],
    ["close", "AbortError", "not-writable"],
    ["close", "InvalidStateError", "not-writable"],
    ["close", "NotFoundError", "missing"],
  ] as const)("%s failing with %s is %s", async (step, name, reason) => {
    const { file, store } = setup();
    file.fail(step, name);
    await failsCleanly(file, store.update(set("x")), {
      ...problem(reason),
      message: expect.stringContaining("Can't use “Jobs.xlsx”: "),
    });
  });

  it.each(["read", "createWritable"] as const)(
    "%s refused because access was withdrawn meanwhile says so",
    async (step) => {
      const { file, store } = setup();
      file.fail(step, "NotAllowedError");
      let asked = 0;
      file.queryPermission = async () => (asked++ === 0 ? "granted" : "prompt");
      await failsCleanly(file, store.update(set("x")), { code: "FileAccess" });
    },
  );

  it("reads again after NotReadableError, twice, then says busy", async () => {
    const { file, store, sleep } = setup();
    file.fail("read", "NotReadableError", "NotReadableError");
    await store.read();
    expect(sleep.mock.calls).toEqual([[100], [100]]);
    file.fail("read", ...Array<string>(3).fill("NotReadableError"));
    await expect(store.read()).rejects.toMatchObject(problem("busy"));
  });

  it("starts again when the file changed before close, keeping the other change", async () => {
    const { file, store } = setup();
    let others = 0;
    file.afterWrite = () => {
      if (others++ === 0) file.change(book("theirs"));
    };
    await store.update(set("ours"));
    expect(cells(file)).toContain(">theirs<");
    expect(cells(file)).toContain(">ours<");
    expect(file.writables).toEqual({ opened: 2, aborted: 1, closed: 1 });
  });

  it("gives up as busy after three changes in a row", async () => {
    const { file, store } = setup();
    let n = 0;
    file.afterWrite = () => file.change(book(`theirs ${n++}`));
    await expect(store.update(set("ours"))).rejects.toMatchObject(
      problem("busy"),
    );
    expect(file.writables).toEqual({ opened: 3, aborted: 3, closed: 0 });
    expect(cells(file)).not.toContain("ours");
  });

  it("aborts when the file is gone at the stamp check", async () => {
    const { file, store } = setup();
    file.afterWrite = () => file.fail("getFile", "NotFoundError");
    await failsCleanly(file, store.update(set("x")), problem("missing"));
  });

  it("names the file in a format error, and passes a plan's own errors on", async () => {
    const { file, store } = setup(new Uint8Array([1, 2, 3]));
    await expect(store.read()).rejects.toMatchObject({
      message: "Can't use “Jobs.xlsx”: it isn't a readable Excel file",
    });
    file.change(book("one"));
    const own = new Error("plan");
    await expect(
      store.update(() => {
        throw own;
      }),
    ).rejects.toBe(own);
    expect(file.writables.opened).toBe(0);
  });

  it("writes a new file, and reports a failure of it", async () => {
    const { file, store } = setup(new Uint8Array());
    await store.writeNew(book("new"));
    expect(cells(file)).toContain(">new<");
    file.fail("write", "QuotaExceededError");
    await expect(store.writeNew(book("x"))).rejects.toMatchObject(
      problem("not-writable"),
    );
    expect(cells(file)).toContain(">new<");
  });
});
