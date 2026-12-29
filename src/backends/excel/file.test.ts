import { describe, expect, it, vi } from "vitest";
import { TrackerError } from "@/errors";
import { FakeFile } from "@@/test/fakes/excel/file";
import { TrackerFile } from "./file";

const text = (s: string) => new TextEncoder().encode(s);
const shown = (f: FakeFile) => new TextDecoder().decode(f.bytes);

function setup(content = "old") {
  const disk = new FakeFile(text(content));
  return { disk, file: new TrackerFile(async () => disk) };
}

async function errorOf(p: Promise<unknown>): Promise<TrackerError> {
  const e: unknown = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(TrackerError);
  return e as TrackerError;
}

describe("read", () => {
  it("answers the content and its stamp", async () => {
    const { file } = setup();
    const r = await file.read();
    expect(new TextDecoder().decode(r.bytes)).toBe("old");
    expect(r.stamp).toBe("1:3");
  });

  it("without a handle the file is on another computer", async () => {
    const file = new TrackerFile(async () => null);
    expect((await errorOf(file.read())).code).toBe("FileElsewhere");
    expect((await errorOf(file.replace(text(""), text("x")))).code).toBe(
      "FileElsewhere",
    );
  });

  it("asks for nothing when access is gone", async () => {
    const { disk, file } = setup();
    disk.permission = "prompt";
    const ask = vi.spyOn(disk, "requestPermission");
    const look = vi.spyOn(disk, "getFile");
    expect((await errorOf(file.read())).code).toBe("FileAccess");
    expect(ask).not.toHaveBeenCalled();
    expect(look).not.toHaveBeenCalled();
  });

  it("reads again when the file was replaced between the two calls", async () => {
    const { disk, file } = setup();
    const real = disk.getFile.bind(disk);
    vi.spyOn(disk, "getFile")
      .mockRejectedValueOnce(
        Object.assign(new Error(), { name: "NotReadableError" }),
      )
      .mockImplementation(real);
    expect((await file.read()).stamp).toBe("1:3");
  });

  it.each([
    ["NotFoundError", "missing"],
    ["NotReadableError", "busy"],
    ["NotAllowedError", "unwritable"],
    ["TypeError", "unreadable"],
  ])("%s is %s", async (name, kind) => {
    const { disk, file } = setup();
    disk.fail.read = name;
    const e = await errorOf(file.read());
    expect(e.code).toBe("FileProblem");
    expect(e.problem).toEqual({ kind });
  });
});

describe("replace", () => {
  it("puts the new content in place and answers its stamp", async () => {
    const { disk, file } = setup();
    const { bytes } = await file.read();
    expect(await file.replace(bytes, text("newer"))).toBe("2:5");
    expect(shown(disk)).toBe("newer");
    expect((await file.read()).stamp).toBe("2:5");
  });

  it("writes nothing when the file changed since it was read", async () => {
    const { disk, file } = setup();
    const { bytes } = await file.read();
    disk.meanwhile = () => disk.change(text("theirs"));
    expect(await file.replace(bytes, text("ours"))).toBeNull();
    expect(shown(disk)).toBe("theirs");
    expect(disk.writes).toBe(0);
  });

  it("a new tracker goes into the empty file that was picked", async () => {
    const { disk, file } = setup("");
    await file.replace(text(""), text("tracker"));
    expect(shown(disk)).toBe("tracker");
  });

  it.each([
    ["open", "NoModificationAllowedError", "busy"],
    ["open", "NotFoundError", "missing"],
    ["open", "NotAllowedError", "unwritable"],
    ["write", "QuotaExceededError", "unwritable"],
    ["close", "InvalidStateError", "busy"],
    ["close", "AbortError", "unwritable"],
  ] as const)(
    "a failure to %s (%s) is %s and leaves the file as it was",
    async (step, name, kind) => {
      const { disk, file } = setup();
      const { bytes } = await file.read();
      disk.fail[step] = name;
      expect((await errorOf(file.replace(bytes, text("new")))).problem).toEqual(
        { kind },
      );
      expect(shown(disk)).toBe("old");
    },
  );

  it("counts as saved when closing fails after the content was put in place", async () => {
    const { disk, file } = setup();
    const { bytes } = await file.read();
    disk.fail.close = "AbortError";
    disk.closeReplaces = true;
    expect(await file.replace(bytes, text("new"))).toBe("2:3");
  });

  it("is not reported as saved when another program replaced it at once", async () => {
    const { disk, file } = setup();
    const { bytes } = await file.read();
    const close = disk.change.bind(disk);
    vi.spyOn(disk, "change").mockImplementation(() => close(text("theirs")));
    expect((await errorOf(file.replace(bytes, text("ours")))).problem).toEqual({
      kind: "busy",
    });
  });

  it("access lost during the write is FileAccess, not a problem", async () => {
    const { disk, file } = setup();
    const { bytes } = await file.read();
    disk.fail.open = "NotAllowedError";
    vi.spyOn(disk, "queryPermission")
      .mockResolvedValueOnce("granted")
      .mockResolvedValue("prompt");
    expect((await errorOf(file.replace(bytes, text("x")))).code).toBe(
      "FileAccess",
    );
  });
});
