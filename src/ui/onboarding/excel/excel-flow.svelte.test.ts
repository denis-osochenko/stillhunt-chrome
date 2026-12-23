import { PRODUCT_NAME } from "@/config";
import { describe, expect, it, vi } from "vitest";
import { until } from "@@/test/helpers/until";
import { TrackerError } from "@/errors";
import type { Services } from "@/ui/shared/services";
import { fakeExcelFiles, fakeServices } from "@@/test/helpers/services";
import { TRACKER_PREVIEW, snap } from "@@/test/helpers/onboarding";
import { createExcelFlow } from "./excel-flow.svelte";

const handle = (name = "Job tracker 2026-12.xlsx") =>
  ({ name }) as unknown as FileSystemFileHandle;

const refused = (code: string) => new TrackerError(code as never, "x");

/** A flow over fake services; `rpc` answers by method name. */
function setup(
  over: {
    rpc?: (m: string, p?: unknown) => Promise<unknown>;
    files?: Partial<Services["files"]>;
  } = {},
) {
  const rpc = vi.fn(
    over.rpc ??
      (async (m: string) => {
        if (m === "tracker.inspectExcel") return { ...TRACKER_PREVIEW };
        return snap({ backend: "excel" });
      }),
  );
  const files = fakeExcelFiles({
    pickNew: vi.fn(async () => handle()),
    pickExisting: vi.fn(async () => handle("Mine.xlsx")),
    store: vi.fn(async () => {}),
    forget: vi.fn(async () => {}),
    ...over.files,
  });
  const services = fakeServices({ rpc: rpc as never, files });
  const host = {
    go: vi.fn(),
    connected: vi.fn(),
    askDiscard: vi.fn(async () => {}),
  };
  const flow = createExcelFlow(services, host);
  return { flow, rpc, files, host };
}

describe("create (excel PRD §4.3)", () => {
  it("a closed save dialog changes nothing", async () => {
    const { flow, rpc, files, host } = setup({
      files: { pickNew: vi.fn(async () => null) },
    });
    await flow.chooseSave();
    expect(files.pickNew).toHaveBeenCalledTimes(1);
    expect(files.store).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalledWith(
      "tracker.createExcel",
      expect.anything(),
    );
    expect(host.connected).not.toHaveBeenCalled();
    expect(flow.formError).toBe("");
  });

  it("asks for the name with .xlsx, stores the handle, then creates the tracker", async () => {
    const { flow, rpc, files, host } = setup();
    await flow.chooseSave();
    expect(files.pickNew).toHaveBeenCalledWith("Job tracker 2026-12.xlsx");
    const id = vi.mocked(files.store).mock.calls[0]?.[0];
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(files.store).toHaveBeenCalledWith(
      id,
      expect.objectContaining({ name: "Job tracker 2026-12.xlsx" }),
    );
    expect(rpc).toHaveBeenCalledWith("tracker.createExcel", {
      fileId: id,
      name: "Job tracker 2026-12.xlsx",
      statusMode: "history",
    });
    const created = rpc.mock.calls.findIndex(
      (c) => c[0] === "tracker.createExcel",
    );
    expect(vi.mocked(files.store).mock.invocationCallOrder[0]).toBeLessThan(
      rpc.mock.invocationCallOrder[created] ?? 0,
    );
    expect(host.connected).toHaveBeenCalledWith({
      snapshot: snap({ backend: "excel" }),
      folderMoveFailed: false,
    });
  });

  it("sends the chosen status mode", async () => {
    const { flow, rpc } = setup();
    flow.form.statusMode = "single";
    await flow.chooseSave();
    expect(rpc).toHaveBeenCalledWith(
      "tracker.createExcel",
      expect.objectContaining({ statusMode: "single" }),
    );
  });

  it("drops characters a file name may not hold, and blank names", async () => {
    const { flow, files } = setup();
    flow.form.name = ' a/b:c*?"<>|d ';
    await flow.chooseSave();
    expect(files.pickNew).toHaveBeenCalledWith("abcd.xlsx");
    expect(flow.nameOk).toBe(true);
    flow.form.name = "   ";
    expect(flow.nameOk).toBe(false);
    await flow.chooseSave();
    expect(files.pickNew).toHaveBeenCalledTimes(1);
  });

  it("a failed create shows its reason under the form and connects nothing", async () => {
    const { flow, host } = setup({
      rpc: async () => {
        throw refused("FileNotWritable");
      },
    });
    await flow.chooseSave();
    expect(flow.formError).toBe(
      "Can't use “Job tracker 2026-12.xlsx”: it can't be changed.",
    );
    expect(host.connected).not.toHaveBeenCalled();
    expect(host.go).not.toHaveBeenCalled();
  });

  it("a save dialog that fails shows the reason under the form", async () => {
    const { flow, files } = setup({
      files: {
        pickNew: vi.fn(async () => {
          throw new Error("boom");
        }),
      },
    });
    await flow.chooseSave();
    expect(flow.formError).toBe("Something went wrong. Try again.");
    expect(files.store).not.toHaveBeenCalled();
  });

  it("a second click while the dialog is open does nothing", async () => {
    let answer: (h: FileSystemFileHandle | null) => void = () => {};
    const { flow, files } = setup({
      files: {
        pickNew: vi.fn(
          () => new Promise<FileSystemFileHandle | null>((r) => (answer = r)),
        ),
      },
    });
    const first = flow.chooseSave();
    await until(() => expect(files.pickNew).toHaveBeenCalled());
    await flow.chooseSave();
    answer(null);
    await first;
    expect(files.pickNew).toHaveBeenCalledTimes(1);
  });

  it("chooseNew opens the form and clears an old error", async () => {
    const { flow, host } = setup();
    flow.chooseNew();
    expect(host.go).toHaveBeenCalledWith("excelNew");
    expect(flow.formError).toBe("");
  });
});

describe("open (excel PRD §4.4)", () => {
  it("a closed open dialog changes nothing", async () => {
    const { flow, files, host, rpc } = setup({
      files: { pickExisting: vi.fn(async () => null) },
    });
    await flow.chooseExisting();
    expect(files.store).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(host.go).not.toHaveBeenCalled();
  });

  it("a tracker opens at once: access is asked, then the tracker is opened", async () => {
    const { flow, files, rpc, host } = setup();
    await flow.chooseExisting();
    expect(files.allowAccess).toHaveBeenCalledWith("id1");
    expect(rpc).toHaveBeenCalledWith("tracker.open", {
      type: "excel",
      fileId: "id1",
      name: "Mine.xlsx",
    });
    expect(
      vi.mocked(files.allowAccess).mock.invocationCallOrder[0],
    ).toBeLessThan(rpc.mock.invocationCallOrder[1] ?? 0);
    expect(host.connected).toHaveBeenCalledTimes(1);
    expect(host.go).not.toHaveBeenCalledWith("excelConfirm");
  });

  it("asks for access before tracker.inspectExcel, so a refusal is shown before the worker reads the file", async () => {
    const { flow, files, rpc } = setup({
      files: {
        allowAccess: vi.fn(async () => {
          throw refused("FileAccess");
        }),
      },
    });
    await flow.chooseExisting();
    expect(rpc).not.toHaveBeenCalled();
    expect(flow.problem?.access).toBe(true);
    expect(files.allowAccess).toHaveBeenCalledWith(
      vi.mocked(files.store).mock.calls[0]?.[0],
    );
  });

  it("asks for access before tracker.inspectExcel", async () => {
    const { flow, files, rpc } = setup();
    await flow.chooseExisting();
    expect(
      vi.mocked(files.allowAccess).mock.invocationCallOrder[0],
    ).toBeLessThan(rpc.mock.invocationCallOrder[0] ?? 0);
  });

  it("a file that is not a tracker is previewed, and nothing is written before Use this file", async () => {
    const preview = { ...TRACKER_PREVIEW, isTracker: false, dataRows: 2 };
    const { flow, files, rpc, host } = setup({
      rpc: async (m: string) =>
        m === "tracker.inspectExcel" ? preview : snap(),
    });
    await flow.chooseExisting();
    expect(host.go).toHaveBeenCalledWith("excelConfirm");
    expect(flow.preview).toEqual(preview);
    expect(rpc.mock.calls.map((c) => c[0])).toEqual(["tracker.inspectExcel"]);
    expect(files.allowAccess).toHaveBeenCalledWith(
      vi.mocked(files.store).mock.calls[0]?.[0],
    );

    await flow.useFile();
    expect(files.allowAccess).toHaveBeenCalledWith("id1");
    expect(rpc).toHaveBeenLastCalledWith(
      "tracker.open",
      expect.objectContaining({ fileId: "id1", name: "Mine.xlsx" }),
    );
    expect(host.connected).toHaveBeenCalledTimes(1);
  });

  it("a password-protected file is refused with its message and nothing is written", async () => {
    const { flow, host, rpc } = setup({
      rpc: async () => {
        throw refused("FileEncrypted");
      },
    });
    await flow.chooseExisting();
    expect(host.go).toHaveBeenCalledWith("excelProblem");
    expect(flow.problem).toEqual({
      access: false,
      message: expect.stringContaining("“Mine.xlsx” has a password"),
    });
    expect(rpc).not.toHaveBeenCalledWith("tracker.open", expect.anything());
    expect(host.connected).not.toHaveBeenCalled();
  });

  it("a file that is not a readable .xlsx is refused with its message", async () => {
    const { flow, host } = setup({
      rpc: async () => {
        throw refused("FileNotExcel");
      },
    });
    await flow.chooseExisting();
    expect(flow.problem?.message).toContain("isn't an Excel file");
    expect(host.go).toHaveBeenCalledWith("excelProblem");
  });

  it("a view-only file is refused as one that can't be changed", async () => {
    const { flow, host } = setup({
      rpc: async (m: string) =>
        m === "tracker.inspectExcel"
          ? { ...TRACKER_PREVIEW, canEdit: false }
          : snap(),
    });
    await flow.chooseExisting();
    expect(flow.problem?.message).toBe(
      "Can't use “Mine.xlsx”: it can't be changed.",
    );
    expect(host.go).toHaveBeenCalledWith("excelProblem");
  });

  it("refused access: Try again re-runs the open, and succeeds once Chrome agrees", async () => {
    const { flow, files, host } = setup({
      files: {
        allowAccess: vi
          .fn()
          .mockRejectedValueOnce(refused("FileAccess"))
          .mockResolvedValueOnce(undefined),
      },
    });
    await flow.chooseExisting();
    expect(flow.problem).toEqual({
      access: true,
      message: `${PRODUCT_NAME} needs to change this file to keep your tracker.`,
    });
    await flow.retry();
    expect(files.allowAccess).toHaveBeenCalledTimes(3);
    expect(host.connected).toHaveBeenCalledTimes(1);
  });

  it("Pick another keeps the problem while the dialog is open, and a closed dialog changes nothing", async () => {
    const { flow, files, host } = setup({
      rpc: async () => {
        throw refused("FileEncrypted");
      },
      files: { pickExisting: vi.fn(async () => null) },
    });
    await flow.chooseExisting();
    const message = flow.problem?.message;
    await flow.pickAnother();
    expect(files.pickExisting).toHaveBeenCalledTimes(2);
    expect(flow.problem?.message).toBe(message);
    expect(host.connected).not.toHaveBeenCalled();
  });

  it("a generic failure reads as the generic copy", async () => {
    const { flow } = setup({
      rpc: async () => {
        throw new Error("boom");
      },
    });
    await flow.chooseExisting();
    expect(flow.problem).toEqual({
      access: false,
      message: "Something went wrong. Try again.",
    });
  });

  it("Back returns to the choice and drops the file and the preview", async () => {
    const { flow, host } = setup({
      rpc: async (m: string) =>
        m === "tracker.inspectExcel"
          ? { ...TRACKER_PREVIEW, isTracker: false }
          : snap(),
    });
    await flow.chooseExisting();
    expect(flow.file).not.toBeNull();
    flow.back();
    expect(host.go).toHaveBeenLastCalledWith("excelChoice");
    expect(flow.file).toBeNull();
    expect(flow.preview).toBeNull();
    expect(flow.problem).toBeNull();
  });
});

describe("queued changes (excel PRD §6)", () => {
  const discardOf = (host: { askDiscard: { mock: { calls: unknown[][] } } }) =>
    host.askDiscard.mock.calls[0] as [
      (discard: boolean) => Promise<void>,
      string,
    ];

  it("create: with queued changes the discard step is asked before the save dialog opens", async () => {
    const { flow, rpc, files, host } = setup({
      rpc: async (m: string) =>
        m === "tracker.load"
          ? snap({ backend: "google-sheets", pendingWrites: 2 })
          : snap({ backend: "excel" }),
    });
    await flow.chooseSave();
    expect(host.askDiscard).toHaveBeenCalledTimes(1);
    expect(discardOf(host)[1]).toBe("excelNew");
    expect(files.pickNew).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalledWith(
      "tracker.createExcel",
      expect.anything(),
    );

    await discardOf(host)[0](true);
    expect(files.pickNew).toHaveBeenCalledWith("Job tracker 2026-12.xlsx");
    expect(rpc).toHaveBeenCalledWith(
      "tracker.createExcel",
      expect.objectContaining({ discardPending: true }),
    );
    expect(host.connected).toHaveBeenCalledTimes(1);
  });

  it("create: a worker that refuses for queued changes asks the discard step, and Discard creates with discardPending", async () => {
    const { flow, rpc, host } = setup({
      rpc: async (m: string, p?: unknown) => {
        if (
          m === "tracker.createExcel" &&
          !(p as { discardPending?: boolean }).discardPending
        )
          throw refused("PendingWrites");
        return snap({ backend: "excel" });
      },
    });
    await flow.chooseSave();
    expect(host.askDiscard).toHaveBeenCalledTimes(1);
    expect(host.connected).not.toHaveBeenCalled();
    expect(flow.formError).toBe("");
    await discardOf(host)[0](true);
    expect(rpc).toHaveBeenLastCalledWith(
      "tracker.createExcel",
      expect.objectContaining({ discardPending: true }),
    );
    expect(host.connected).toHaveBeenCalledTimes(1);
  });

  it("open: a worker that refuses for queued changes asks the discard step, and Discard opens with discardPending", async () => {
    const { flow, rpc, host } = setup({
      rpc: async (m: string, p?: unknown) => {
        if (m === "tracker.inspectExcel") return { ...TRACKER_PREVIEW };
        if (
          m === "tracker.open" &&
          !(p as { discardPending?: boolean }).discardPending
        )
          throw refused("PendingWrites");
        return snap({ backend: "excel" });
      },
    });
    await flow.chooseExisting();
    expect(host.askDiscard).toHaveBeenCalledTimes(1);
    expect(discardOf(host)[1]).toBe("excelChoice");
    expect(host.connected).not.toHaveBeenCalled();
    await discardOf(host)[0](true);
    expect(rpc).toHaveBeenLastCalledWith(
      "tracker.open",
      expect.objectContaining({ discardPending: true }),
    );
    expect(host.connected).toHaveBeenCalledTimes(1);
  });

  it("with no queued changes the discard step never shows", async () => {
    const { flow, host } = setup();
    await flow.chooseSave();
    await flow.chooseExisting();
    expect(host.askDiscard).not.toHaveBeenCalled();
    expect(host.connected).toHaveBeenCalledTimes(2);
  });
});

describe("the tracker id of an opened file (excel PRD §7.3)", () => {
  it("a file with a tracker id is stored under that id, the temporary id is dropped, and the tracker opens by it", async () => {
    const { flow, rpc, files } = setup({
      rpc: async (m: string) =>
        m === "tracker.inspectExcel"
          ? { ...TRACKER_PREVIEW, trackerId: "file-tid" }
          : snap({ backend: "excel" }),
    });
    await flow.chooseExisting();
    const temp = vi.mocked(files.store).mock.calls[0]?.[0];
    expect(temp).toMatch(/^[0-9a-f-]{36}$/);
    expect(temp).not.toBe("file-tid");
    expect(files.store).toHaveBeenNthCalledWith(
      2,
      "file-tid",
      expect.objectContaining({ name: "Mine.xlsx" }),
    );
    expect(files.forget).toHaveBeenCalledWith(temp);
    expect(rpc).toHaveBeenCalledWith("tracker.inspectExcel", {
      fileId: temp,
    });
    expect(rpc).toHaveBeenCalledWith(
      "tracker.open",
      expect.objectContaining({ type: "excel", fileId: "file-tid" }),
    );
  });

  it("a file without a tracker id keeps the temporary id, which the tracker opens by", async () => {
    const { flow, rpc, files } = setup({
      rpc: async (m: string) =>
        m === "tracker.inspectExcel"
          ? { ...TRACKER_PREVIEW, trackerId: undefined }
          : snap({ backend: "excel" }),
    });
    await flow.chooseExisting();
    const temp = vi.mocked(files.store).mock.calls[0]?.[0];
    expect(files.store).toHaveBeenCalledTimes(1);
    expect(files.forget).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith(
      "tracker.open",
      expect.objectContaining({ fileId: temp }),
    );
  });
});

describe("the file name limit (excel PRD §4.3)", () => {
  it("a 200-character name: the save dialog gets a name of at most 200 characters, ending .xlsx", async () => {
    const { flow, files } = setup();
    flow.form.name = "a".repeat(200);
    await flow.chooseSave();
    expect(files.pickNew).toHaveBeenCalledWith("a".repeat(195) + ".xlsx");
  });

  it("an existing file with a 200-character name opens", async () => {
    const name = "b".repeat(195) + ".xlsx";
    const { flow, rpc } = setup({
      files: { pickExisting: vi.fn(async () => handle(name)) },
    });
    await flow.chooseExisting();
    expect(rpc).toHaveBeenCalledWith(
      "tracker.open",
      expect.objectContaining({ name }),
    );
  });
});
