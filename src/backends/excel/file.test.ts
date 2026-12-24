import { describe, expect, it } from "vitest";
import { FakeFileHandle, type Step } from "@@/test/fakes/excel/handle";
import { FakeHandles } from "@@/test/fakes/excel/handles";
import { expectTrackerError } from "@@/test/contracts/backend/harness";
import type { TrackerErrorCode } from "@/errors";
import { FileSource, probeHandle } from "./file";

const BYTES = new Uint8Array([1, 2, 3]);
const NEXT = new Uint8Array([4, 5]);

async function source() {
  const handle = new FakeFileHandle("Jobs.xlsx", BYTES);
  const handles = new FakeHandles();
  await handles.put("id", handle.asHandle());
  return { handle, handles, file: new FileSource(handles, "id", "Jobs.xlsx") };
}

/** A whole read and replace, as a save does it. */
async function save(file: FileSource): Promise<void> {
  const { handle, stamp } = await file.read();
  await file.replace(handle, NEXT, stamp);
}

const moved = "it was moved, renamed or deleted";
const busy = "another program is using it";
const unchangeable = "it can't be changed";

describe("FileSource", () => {
  it.each<[Step, string, string]>([
    ["getFile", "NotFoundError", moved],
    ["getFile", "SecurityError", unchangeable],
    ["read", "NotFoundError", moved],
    ["createWritable", "NoModificationAllowedError", busy],
    ["createWritable", "NotFoundError", moved],
    ["createWritable", "NotAllowedError", unchangeable],
    ["write", "InvalidStateError", busy],
    ["write", "QuotaExceededError", unchangeable],
    ["close", "NoModificationAllowedError", busy],
    ["close", "AbortError", unchangeable],
    ["queryPermission", "TypeError", unchangeable],
  ])("%s failing with %s leaves the file", async (step, name, reason) => {
    const { handle, file } = await source();
    handle.fail(step, name);
    const err = await expectTrackerError(save(file), "FileProblem");
    expect(err.message).toBe(`Can't use “Jobs.xlsx”: ${reason}.`);
    expect(handle.bytes).toEqual(BYTES);
  });

  it("reads again when the file changed under the read, three times", async () => {
    const { handle, file } = await source();
    handle.fail("read", "NotReadableError", 2);
    expect((await file.read()).bytes).toEqual(BYTES);
    handle.fail("read", "NotReadableError", 3);
    const err = await expectTrackerError(file.read(), "FileProblem");
    expect(err.message).toContain(busy);
  });

  it.each<[string, TrackerErrorCode]>([
    ["no handle", "FileNotHere"],
    ["permission prompt", "FileAccess"],
    ["permission denied", "FileAccess"],
  ])("with %s throws %s", async (state, code) => {
    const { handle, handles, file } = await source();
    if (state === "no handle") await handles.remove("id");
    else handle.permission = state.split(" ")[1] as PermissionState;
    await expectTrackerError(file.read(), code);
  });

  it("asks for access again when it was taken away during a write", async () => {
    const { handle, file } = await source();
    const read = await file.read();
    handle.permission = "prompt";
    handle.fail("createWritable", "NotAllowedError");
    const err = await expectTrackerError(
      file.replace(read.handle, NEXT, read.stamp),
      "FileAccess",
    );
    expect(err.message).toBe(
      "Allow access to “Jobs.xlsx” to see the latest copy and make changes.",
    );
  });

  it("replaces nothing when the file is no longer the one read", async () => {
    const { handle, file } = await source();
    const read = await file.read();
    const theirs = new Uint8Array([9, 9, 9, 9]);
    handle.beforeClose = () => handle.edit(theirs);
    expect(await file.replace(read.handle, NEXT, read.stamp)).toBe(false);
    expect(handle.bytes).toEqual(theirs);
    expect(handle.saves).toBe(0);
  });

  it("answers the stamp of the file as left", async () => {
    const { handle, file } = await source();
    const read = await file.read();
    expect(await file.replace(read.handle, NEXT, read.stamp)).toBe("1001:2");
    expect(handle.bytes).toEqual(NEXT);
  });

  it("probes without ever throwing", async () => {
    const { handle, handles, file } = await source();
    expect(await file.probe()).toBe("1000:3");
    handle.permission = "prompt";
    expect(await file.probe()).toBe("no-access");
    handle.permission = "granted";
    handle.fail("getFile", "NotFoundError");
    expect(await probeHandle(handle.asHandle())).toBe("missing");
    handle.fail("getFile", "SecurityError");
    expect(await file.probe()).toBe("unreadable");
    await handles.remove("id");
    expect(await file.probe()).toBe("missing");
  });
});
