import { describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { Services } from "@/ui/shared/services";
import { must } from "@@/test/helpers/must";
import { fakeFiles } from "@@/test/helpers/services";
import { initialForm, initialUi } from "../initial-state";
import type { Action, Step } from "../types";
import { createExcelFlow, type ExcelFlowDeps } from "./flow";

/** A stand-in for the picker's handle: only `name` reaches the tracker. */
const handle = (name: string) => ({ name }) as FileSystemFileHandle;

const snap = (): TrackerSnapshot => ({
  backend: "excel-file",
  source: { name: "Job tracker", id: "file-id" },
  schema: null,
  rows: [],
  unknownLabels: [],
  loadedAt: 1,
  stale: false,
  pendingWrites: 0,
  readOnly: false,
});

type Fakes = {
  rpc: ReturnType<typeof vi.fn>;
  files: Services["files"];
  inspect: ReturnType<typeof vi.fn>;
  created: ReturnType<typeof vi.fn>;
};

function setup(over: Partial<Fakes> = {}) {
  const ui = initialUi();
  const form = initialForm();
  form.name = "Job tracker";
  const steps: Step[] = [];
  const failures: { e: unknown; backTo: Step | undefined; again: Action }[] =
    [];
  const fakes: Fakes = {
    rpc:
      over.rpc ??
      vi.fn(async () => ({ snapshot: snap(), folderMoveFailed: false })),
    files: fakeFiles(over.files),
    inspect: over.inspect ?? vi.fn(async () => {}),
    created: over.created ?? vi.fn(),
  };
  const deps: ExcelFlowDeps = {
    rpc: fakes.rpc as ExcelFlowDeps["rpc"],
    files: fakes.files,
    ui,
    form,
    go: (step) => steps.push(step),
    fail: async (e, again, backTo) => {
      failures.push({ e, backTo, again });
    },
    inspectThenOpen: fakes.inspect as ExcelFlowDeps["inspectThenOpen"],
    created: fakes.created as ExcelFlowDeps["created"],
  };
  return { flow: createExcelFlow(deps), ui, form, steps, failures, ...fakes };
}

describe("createExcelFlow", () => {
  it("a closed save dialog creates nothing and leaves the form alone", async () => {
    const s = setup();
    await s.flow.create();
    expect(s.files.save).toHaveBeenCalledWith("Job tracker.xlsx");
    expect(s.rpc).not.toHaveBeenCalled();
    expect(s.created).not.toHaveBeenCalled();
    expect(s.steps).toEqual([]);
    expect(s.ui.saving).toBe(false);
  });

  it("saving creates the tracker in the picked file", async () => {
    const s = setup({
      files: fakeFiles({ save: vi.fn(async () => handle("Job tracker.xlsx")) }),
    });
    await s.flow.create();
    expect(s.files.register).toHaveBeenCalledOnce();
    expect(s.rpc).toHaveBeenCalledWith("tracker.create", {
      type: "excel-file",
      statusMode: "history",
      fileId: "file-id",
    });
    expect(s.ui.result?.snapshot.backend).toBe("excel-file");
    expect(s.steps).toEqual(["working"]);
    expect(s.created).toHaveBeenCalledOnce();
    expect(s.ui.saving).toBe(false);
  });

  it("a failed create asks for the save location again on retry", async () => {
    const rpc = vi.fn();
    rpc.mockRejectedValueOnce(new Error("boom"));
    rpc.mockResolvedValue({ snapshot: snap() });
    const save = vi.fn(async () => handle("Job tracker.xlsx"));
    const s = setup({ rpc: rpc as never, files: fakeFiles({ save }) });
    await s.flow.create();
    expect(s.failures).toHaveLength(1);
    expect(s.failures[0]?.backTo).toBe("excelForm");
    await must(s.failures[0]).again(false);
    // The failed create leaves nothing behind, so the retry starts fresh.
    expect(save).toHaveBeenCalledTimes(2);
    expect((rpc.mock.calls as unknown[][]).map((c) => c[1])).toEqual([
      { type: "excel-file", statusMode: "history", fileId: "file-id" },
      { type: "excel-file", statusMode: "history", fileId: "file-id" },
    ]);
    expect(s.created).toHaveBeenCalledOnce();
  });

  it("a failing save dialog or registry reports back to the form", async () => {
    const save = setup({
      files: fakeFiles({
        save: vi.fn(async () => {
          throw new Error("dialog");
        }),
      }),
    });
    await save.flow.create();
    expect(save.failures[0]?.backTo).toBe("excelForm");
    const reg = setup({
      files: fakeFiles({
        save: vi.fn(async () => handle("Job tracker.xlsx")),
        register: vi.fn(async () => {
          throw new Error("registry");
        }),
      }),
    });
    await reg.flow.create();
    expect(reg.failures[0]?.backTo).toBe("excelForm");
    expect(reg.rpc).not.toHaveBeenCalled();
  });

  it("a closed open dialog returns to the choice and changes nothing", async () => {
    const s = setup();
    await s.flow.chooseExisting();
    expect(s.files.open).toHaveBeenCalledOnce();
    expect(s.files.register).not.toHaveBeenCalled();
    expect(s.steps).toEqual(["excelChoice"]);
  });

  it("a refused change access asks again on the permission step", async () => {
    const s = setup({
      files: fakeFiles({
        open: vi.fn(async () => handle("Job tracker.xlsx")),
        requestAccess: vi.fn(async () => false),
      }),
    });
    await s.flow.chooseExisting();
    expect(s.ui.permission).toEqual({
      file: { fileId: "file-id", name: "Job tracker.xlsx", type: "excel-file" },
    });
    expect(s.steps).toEqual(["permissionRefused"]);
    expect(s.inspect).not.toHaveBeenCalled();
    expect(s.ui.picking).toBe(false);
  });

  it("granted change access inspects the picked file at once", async () => {
    const s = setup({
      files: fakeFiles({ open: vi.fn(async () => handle("Job tracker.xlsx")) }),
    });
    await s.flow.chooseExisting();
    expect(s.inspect).toHaveBeenCalledWith({
      fileId: "file-id",
      name: "Job tracker.xlsx",
      type: "excel-file",
    });
    expect(s.ui.permission).toBeNull();
  });

  it("Try again asks once more; it continues only when access is granted", async () => {
    let allowed = false;
    const requestAccess = vi.fn(async () => allowed);
    const refused = setup({
      files: fakeFiles({ requestAccess: requestAccess as never }),
    });
    await refused.flow.tryAgainAccess();
    expect(requestAccess).not.toHaveBeenCalled(); // no file picked yet
    refused.ui.permission = {
      file: { fileId: "f1", name: "a.xlsx", type: "excel-file" },
    };
    await refused.flow.tryAgainAccess();
    expect(refused.inspect).not.toHaveBeenCalled();
    expect(refused.ui.permission).not.toBeNull();
    allowed = true;
    await refused.flow.tryAgainAccess();
    expect(refused.inspect).toHaveBeenCalledWith({
      fileId: "f1",
      name: "a.xlsx",
      type: "excel-file",
    });
    expect(refused.ui.permission).toBeNull();
  });

  it("a failing open dialog or registry reports back to the choice", async () => {
    const dlg = setup({
      files: fakeFiles({
        open: vi.fn(async () => {
          throw new Error("dialog");
        }),
      }),
    });
    await dlg.flow.chooseExisting();
    expect(dlg.failures[0]?.backTo).toBe("excelChoice");
    const reg = setup({
      files: fakeFiles({
        open: vi.fn(async () => handle("Job tracker.xlsx")),
        register: vi.fn(async () => {
          throw new Error("registry");
        }),
      }),
    });
    await reg.flow.chooseExisting();
    expect(reg.failures[0]?.backTo).toBe("excelChoice");
    expect(reg.inspect).not.toHaveBeenCalled();
  });
});
