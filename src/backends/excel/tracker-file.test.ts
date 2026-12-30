import { describe, expect, it } from "vitest";
import { FakeFile, type FileStep } from "@@/test/fakes/excel/fake-file";
import type { TrackerError } from "@/errors";
import { TrackerFile } from "./tracker-file";

const OLD = new Uint8Array([1, 2, 3]);
const NEW = new Uint8Array([4, 5, 6, 7]);

function setup(file = new FakeFile(OLD)) {
  const slept: number[] = [];
  return {
    file,
    slept,
    tracker: new TrackerFile(file, async (ms) => void slept.push(ms)),
  };
}
/** "code" or "code reason" of what a call fails with. */
const failure = (p: Promise<unknown>): Promise<string> =>
  p.then(
    () => "none",
    (e: TrackerError) => [e.code, e.file?.reason].filter(Boolean).join(" "),
  );

describe("TrackerFile.read", () => {
  it("gives bytes, stamp and name", async () => {
    expect(await setup().tracker.read()).toEqual({
      bytes: OLD,
      stamp: { lastModified: 1000, size: 3 },
      name: "tracker.xlsx",
    });
  });

  it("asks for the right to change the file unless told otherwise", async () => {
    const { file, tracker } = setup();
    file.permission = "prompt";
    expect(await failure(tracker.read())).toBe("FileAccess");
    expect(await failure(tracker.read("read"))).toBe("FileAccess");
  });

  it.each<[FileStep, string, string]>([
    ["getFile", "NotFoundError", "FileProblem missing"],
    ["getFile", "NotAllowedError", "FileProblem notWritable"],
    ["getFile", "SecurityError", "FileProblem notWritable"],
    ["read", "NotReadableError", "FileProblem locked"],
    ["read", "NotFoundError", "FileProblem missing"],
  ])("%s: %s is %s", async (step, name, expected) => {
    const { file, tracker } = setup();
    file.fail(step, name);
    expect(await failure(tracker.read())).toBe(expected);
  });

  it("access withdrawn in the middle", async () => {
    const { file, tracker } = setup();
    const get = file.getFile.bind(file);
    file.getFile = () => {
      file.permission = "prompt";
      return get();
    };
    expect(await failure(tracker.read())).toBe("FileAccess");
  });

  it("tries once more, 200 ms later, while another program writes", async () => {
    const { file, slept, tracker } = setup();
    file.fail("read", "NotReadableError", 1);
    expect((await tracker.read()).bytes).toEqual(OLD);
    expect(slept).toEqual([200]);
  });
});

describe("TrackerFile.replace", () => {
  it("replaces the file whole", async () => {
    const { file, tracker } = setup();
    const { stamp } = await tracker.read();
    expect(await tracker.replace(NEW, stamp)).toBe(true);
    expect([file.bytes, file.saves, file.aborts]).toEqual([NEW, 1, 0]);
  });

  it("writes nothing over a file changed or deleted since", async () => {
    for (const other of [new Uint8Array([9, 9, 9]), null]) {
      const { file, tracker } = setup();
      const { stamp } = await tracker.read();
      file.beforeClose = () => file.change(other);
      expect(await tracker.replace(NEW, stamp)).toBe(false);
      expect([file.bytes, file.saves, file.aborts]).toEqual([other, 0, 1]);
      expect(await tracker.changed()).toBe(true);
    }
  });

  it.each<[FileStep, string, string]>([
    ["createWritable", "NoModificationAllowedError", "FileProblem locked"],
    ["createWritable", "InvalidStateError", "FileProblem locked"],
    ["createWritable", "NotAllowedError", "FileProblem notWritable"],
    ["createWritable", "NotFoundError", "FileProblem notWritable"],
    ["write", "QuotaExceededError", "FileProblem notWritable"],
    ["close", "AbortError", "FileProblem locked"],
    ["close", "NoModificationAllowedError", "FileProblem locked"],
    ["close", "UnknownError", "FileProblem notWritable"],
  ])("%s: %s is %s, and the file stays", async (step, name, expected) => {
    const { file, tracker } = setup();
    const { stamp } = await tracker.read();
    file.fail(step, name);
    expect(await failure(tracker.replace(NEW, stamp))).toBe(expected);
    expect([file.bytes, file.saves]).toEqual([OLD, 0]);
    expect(file.aborts).toBe(step === "createWritable" ? 0 : 1);
    // While it lasts, the poll neither tries again nor clears the notice.
    expect(await tracker.changed()).toBe(false);
  });

  it("access withdrawn before the save", async () => {
    const { file, tracker } = setup();
    const { stamp } = await tracker.read();
    file.permission = "prompt";
    expect(await failure(tracker.replace(NEW, stamp))).toBe("FileAccess");
    expect(file.bytes).toEqual(OLD);
  });
});

describe("TrackerFile.changed after a blocked step", () => {
  it.each<[FileStep, string]>([
    ["read", "NotReadableError"],
    ["createWritable", "NoModificationAllowedError"],
    ["createWritable", "NotAllowedError"],
  ])("%s, %s: says so once the file is free again", async (step, name) => {
    const { file, tracker } = setup();
    const { stamp } = await tracker.read();
    file.fail(step, name);
    await failure(
      step === "read" ? tracker.read() : tracker.replace(NEW, stamp),
    );
    for (let i = 0; i < 3; i++) expect(await tracker.changed()).toBe(false);
    file.heal();
    expect(await tracker.changed()).toBe(true);
    await tracker.read();
    expect(await tracker.changed()).toBe(false);
    expect([file.bytes, file.saves]).toEqual([OLD, 0]);
  });

  // Only a save shows that one can be finished, so a read is asked for, less and less often.
  it.each<[FileStep, string]>([
    ["close", "NoModificationAllowedError"],
    ["write", "QuotaExceededError"],
  ])(
    "%s, %s: asks for a read after a growing number of polls",
    async (step, name) => {
      const { file, tracker } = setup();
      file.fail(step, name);
      const polls = async () => {
        const { stamp } = await tracker.read();
        await failure(tracker.replace(NEW, stamp));
        let n = 1;
        while (!(await tracker.changed()) && n < 100) n++;
        return n;
      };
      const waits: number[] = [];
      for (let i = 0; i < 8; i++) waits.push(await polls());
      expect(waits).toEqual([2, 4, 8, 16, 32, 64, 64, 64]);

      file.heal();
      const { stamp } = await tracker.read();
      expect(await tracker.changed()).toBe(false);
      await tracker.replace(NEW, stamp);
      file.fail("close", "NoModificationAllowedError");
      expect(await polls()).toBe(2);
    },
  );

  it("a healthy file is never tried", async () => {
    const { file, tracker } = setup();
    await tracker.read();
    file.fail("read", "NotReadableError").fail("createWritable", "AbortError");
    expect(await tracker.changed()).toBe(false);
    expect(file.aborts).toBe(0);
  });
});

describe("TrackerFile.changed", () => {
  it("is true before the first read, then only for a new time, size or state", async () => {
    const { file, tracker } = setup();
    expect(await tracker.changed()).toBe(true);
    const { stamp } = await tracker.read();
    expect(await tracker.changed()).toBe(false);
    await tracker.replace(NEW, stamp);
    expect(await tracker.changed()).toBe(false);

    file.change(OLD);
    expect(await tracker.changed()).toBe(true);
    await tracker.read();
    file.permission = "prompt";
    expect(await tracker.changed()).toBe(true);
  });

  it("sees another size at the same time", async () => {
    const { file, tracker } = setup();
    await tracker.read();
    // Some file systems keep times coarsely: a save can leave the time as it was.
    file.bytes = NEW;
    expect(await tracker.changed()).toBe(true);
  });

  it("a state that stopped a read is not new until it ends", async () => {
    const { file, tracker } = setup();
    for (const [stop, end] of [
      [() => (file.permission = "prompt"), () => (file.permission = "granted")],
      [() => (file.bytes = null), () => (file.bytes = OLD)],
    ] as const) {
      stop();
      await failure(tracker.read());
      expect(await tracker.changed()).toBe(false);
      end();
      expect(await tracker.changed()).toBe(true);
      await tracker.read();
    }
  });
});
