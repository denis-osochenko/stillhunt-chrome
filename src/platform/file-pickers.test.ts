import { describe, expect, it, vi } from "vitest";
import { fileServices } from "./file-pickers";
import { FakeFileHandle } from "@@/test/fakes/excel/file-handle";
import { FakeExcelFiles } from "@@/test/fakes/excel/files";

function setup(scope: object = {}) {
  const files = new FakeExcelFiles();
  const handles = {
    get: (id: string) => files.get(id),
    put: vi.fn(async (id: string, h: FileSystemFileHandle) => {
      files.pick(id, h as unknown as FakeFileHandle);
    }),
    move: (a: string, b: string) => files.move(a, b),
    keepOnly: (id: string | null) => files.keepOnly(id),
  };
  return { files, handles, services: fileServices(handles, () => scope) };
}
const closed = () => Promise.reject(new DOMException("closed", "AbortError"));

describe("file pickers", () => {
  it("looks the pickers up at the call", async () => {
    const scope: Record<string, unknown> = {};
    const { services } = setup(scope);
    expect(services.canPick()).toBe(false);
    scope.showSaveFilePicker = async () => new FakeFileHandle().asHandle();
    expect(services.canPick()).toBe(false);
    scope.showOpenFilePicker = async () => [new FakeFileHandle().asHandle()];
    expect(services.canPick()).toBe(true);
    await expect(services.pickNew("a.xlsx")).resolves.toMatchObject({
      name: "Job tracker.xlsx",
    });
  });

  it("passes the options and keeps the picked handle before answering", async () => {
    const file = new FakeFileHandle("Mine.xlsx");
    const save = vi.fn<(o: object) => Promise<FileSystemFileHandle>>(async () =>
      file.asHandle(),
    );
    const open = vi.fn<(o: object) => Promise<FileSystemFileHandle[]>>(
      async () => [file.asHandle()],
    );
    const { services, files } = setup({
      showSaveFilePicker: save,
      showOpenFilePicker: open,
    });
    const made = await services.pickNew("Mine.xlsx");
    expect(files.handles.get(made?.id ?? "")).toBe(file);
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      suggestedName: "Mine.xlsx",
      excludeAcceptAllOption: true,
      types: [{ description: "Excel file" }],
    });
    const found = await services.pickExisting();
    expect(found?.name).toBe("Mine.xlsx");
    expect(found?.id).not.toBe(made?.id);
    expect(open.mock.calls[0]?.[0]).toMatchObject({ multiple: false });
  });

  it("answers null for a closed dialog and passes other errors on", async () => {
    const { services, handles } = setup({
      showSaveFilePicker: closed,
      showOpenFilePicker: () =>
        Promise.reject(new DOMException("no", "SecurityError")),
    });
    await expect(services.pickNew("a.xlsx")).resolves.toBeNull();
    await expect(services.pickExisting()).rejects.toMatchObject({
      name: "SecurityError",
    });
    expect(handles.put).not.toHaveBeenCalled();
  });

  it("asks for access to a loaded handle without any wait", async () => {
    const { services, files } = setup();
    const file = new FakeFileHandle();
    file.permission = "prompt";
    files.pick("a", file);
    await services.preload("a");
    const asked = services.request("a");
    expect(file.calls).toEqual(["requestPermission"]); // already, in the click
    await expect(asked).resolves.toBe(true);
  });

  it("gives false for a refusal, a missing click or no handle", async () => {
    const { services, files } = setup();
    const file = new FakeFileHandle();
    file.permission = "prompt";
    file.answer = "denied";
    files.pick("a", file);
    await expect(services.request("a")).resolves.toBe(false);
    file.requestPermission = () =>
      Promise.reject(new DOMException("no click", "SecurityError"));
    await expect(services.request("a")).resolves.toBe(false);
    await expect(services.request("b")).resolves.toBe(false);
  });

  it("probes the stamp, the access and whether the file is there", async () => {
    const { services, files } = setup();
    await expect(services.probe("a")).resolves.toBe("none");
    const file = new FakeFileHandle("x.xlsx", new Uint8Array(3));
    files.pick("a", file);
    await expect(services.probe("a")).resolves.toBe("ok:1000:3");
    file.permission = "prompt";
    await expect(services.probe("a")).resolves.toBe("denied");
    file.permission = "granted";
    file.fail("getFile", "NotFoundError");
    await expect(services.probe("a")).resolves.toBe("gone");
    expect(file.calls).not.toContain("read");
  });
});
