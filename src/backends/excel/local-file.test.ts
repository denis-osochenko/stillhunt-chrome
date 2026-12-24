import { describe, expect, it } from "vitest";
import { FakeDisk } from "@@/test/fakes/excel/file-handle";
import { LocalFile } from "./local-file";

const BYTES = new Uint8Array([1, 2, 3]);
const setup = (): { disk: FakeDisk; file: LocalFile } => {
  const disk = new FakeDisk(BYTES);
  return { disk, file: new LocalFile(disk.handle) };
};
const reason = (p: Promise<unknown>): Promise<string> =>
  p.then(
    () => "done",
    (e: { code: string; message: string }) => `${e.code}: ${e.message}`,
  );

describe("LocalFile", () => {
  it("reads the bytes with the version they belong to", async () => {
    const { disk, file } = setup();
    const { bytes, stamp } = await file.read();
    expect([...bytes]).toEqual([1, 2, 3]);
    expect(await file.stamp()).toBe(stamp);
    disk.replace(new Uint8Array([9]));
    expect(await file.stamp()).not.toBe(stamp);
    expect(file.name).toBe(disk.name);
  });

  it("replaces the file and returns its new version", async () => {
    const { disk, file } = setup();
    const { stamp } = await file.read();
    const next = await file.write(new Uint8Array([7, 8]), stamp);
    expect([...disk.bytes]).toEqual([7, 8]);
    expect(next).toBe(await file.stamp());
  });

  it("writes nothing when another program saved in between", async () => {
    const { disk, file } = setup();
    const { stamp } = await file.read();
    disk.beforeSave = () => disk.replace(new Uint8Array([5]));
    expect(await file.write(new Uint8Array([7]), stamp)).toBeNull();
    expect([...disk.bytes]).toEqual([5]);
  });

  it.each(["prompt", "denied"] as const)(
    "asks for access when it is %s, without touching the file",
    async (permission) => {
      const { disk, file } = setup();
      disk.permission = permission;
      for (const p of [file.read(), file.stamp(), file.write(BYTES, null)])
        expect(await reason(p)).toMatch(/^FileAccess/);
      expect(disk.asked).toBe(0);
    },
  );

  it.each([
    ["getFile", "NotFoundError", "it was moved, renamed or deleted"],
    ["getFile", "SomethingElse", "another program is using it"],
    ["read", "NotReadableError", "another program is using it"],
    ["getFile", "NotAllowedError", "another program is using it"],
  ] as const)("a read that fails in %s with %s", async (step, name, want) => {
    const { disk, file } = setup();
    disk.fail[step] = name;
    expect(await reason(file.read())).toBe(`FileProblem: ${want}`);
  });

  it.each([
    ["createWritable", "NotFoundError", "it was moved, renamed or deleted"],
    [
      "createWritable",
      "NoModificationAllowedError",
      "another program is using it",
    ],
    ["createWritable", "NotAllowedError", "it can't be changed"],
    ["close", "InvalidStateError", "another program is using it"],
    ["close", "QuotaExceededError", "it can't be changed"],
  ] as const)(
    "a save that fails in %s with %s leaves the file",
    async (step, name, want) => {
      const { disk, file } = setup();
      disk.fail[step] = name;
      expect(await reason(file.write(new Uint8Array([7]), null))).toBe(
        `FileProblem: ${want}`,
      );
      expect(disk.bytes).toBe(BYTES);
    },
  );

  it("access withdrawn during a call is an access question, not a file problem", async () => {
    const { disk, file } = setup();
    const query = disk.handle.queryPermission;
    let asked = 0;
    disk.handle.queryPermission = async (o) => {
      const now = await query(o);
      if (asked++ === 0) disk.permission = "prompt";
      return now;
    };
    expect(await reason(file.read())).toMatch(/^FileAccess/);
  });

  it("tries a read once more when the file changed under it", async () => {
    const { disk, file } = setup();
    const getFile = disk.handle.getFile;
    disk.fail.read = "NotReadableError";
    disk.handle.getFile = async () => {
      const f = await getFile();
      setTimeout(() => delete disk.fail.read, 0);
      return f;
    };
    const first = file.read();
    disk.handle.getFile = async () => {
      delete disk.fail.read;
      return getFile();
    };
    expect([...(await first).bytes]).toEqual([1, 2, 3]);
  });
});
