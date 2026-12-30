// @vitest-environment happy-dom
/** The board over an Excel tracker (excel LLD §11.4). */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { fileProblem, noAccess } from "@/backends/excel/problem";
import { toErrorInfo, type TrackerError } from "@/errors";
import type { FileServices } from "@/ui/storage/excel/services";
import {
  controllerRows,
  controllerSnap,
  createControllerSetup,
  done,
  failed,
  GLOBEX,
  transition,
  type ControllerHandler,
} from "@@/test/helpers/board";

const { setup, destroyAll } = createControllerSetup();
beforeEach(() => {
  vi.useFakeTimers();
  fakeBrowser.reset();
});
afterEach(() => {
  destroyAll();
  vi.useRealTimers();
});

const NAME = "Jobs.xlsx";
const file = (e?: TrackerError) =>
  controllerSnap(controllerRows(), {
    backend: "excel",
    source: { id: "f1", name: NAME },
    ...(e ? { error: toErrorInfo(e), stale: true } : {}),
  });

async function open(
  o: {
    server?: ReturnType<typeof file>;
    handlers?: Record<string, ControllerHandler>;
    files?: Partial<FileServices>;
  } = {},
) {
  const t = setup({ ...o, server: o.server ?? file() });
  await t.ctl.init();
  const reads = () =>
    t.calls("tracker.load").length + t.calls("tracker.refresh").length;
  return { ...t, reads };
}

it("is writable while the file works, and not with any of its errors", async () => {
  const { ctl, push } = await open();
  expect(ctl.writable).toBe(true);
  push(file(noAccess(NAME)));
  expect([ctl.writable, ctl.notice?.kind]).toEqual([false, "fileAccess"]);
  push(file(fileProblem(NAME, "missing")));
  expect([ctl.writable, ctl.notice?.kind]).toEqual([false, "fileProblem"]);
  push(file());
  expect([ctl.writable, ctl.notice]).toEqual([true, null]);
});

it("Allow asks for this file and then reads it", async () => {
  const ask = vi.fn(async () => false);
  const { ctl, calls } = await open({
    server: file(noAccess(NAME)),
    files: { ask },
  });
  await ctl.allowFile();
  expect(ask).toHaveBeenCalledWith("f1");
  expect(calls("tracker.refresh")).toHaveLength(0);
  ask.mockResolvedValue(true);
  await ctl.allowFile();
  expect(calls("tracker.refresh")).toHaveLength(1);
});

it("the notice says more while Chrome asks", async () => {
  let answer: (v: boolean) => void = () => {};
  const { ctl } = await open({
    server: file(noAccess(NAME)),
    files: { ask: () => new Promise((r) => (answer = r)) },
  });
  const asked = ctl.allowFile();
  await vi.advanceTimersByTimeAsync(300);
  expect(ctl.notice?.text).toContain("“Allow on every visit”");
  answer(false);
  await asked;
  expect(ctl.notice?.text).not.toContain("“Allow on every visit”");
});

it("a move that fails on the file goes back, says why and keeps the notice", async () => {
  const problem = fileProblem(NAME, "locked");
  const { ctl, push, reads, col } = await open({
    handlers: {
      "tracker.setStatus": () => failed("FileProblem", problem.message),
    },
  });
  const before = reads();
  const moved = ctl.move(GLOBEX, "Rejected");
  push(file(problem)); // the worker publishes what stopped the save
  await moved;
  expect(col("Applied")).toContain("Globex");
  expect(ctl.toast?.text).toBe(problem.message);
  expect(ctl.notice?.kind).toBe("fileProblem");
  expect(reads()).toBe(before);
});

it("an edit and an undo that fail on the file do not read either", async () => {
  const no = () => failed("FileProblem", "x");
  const { ctl, reads } = await open({
    handlers: {
      "tracker.updateCells": no,
      "tracker.undoStatus": no,
      "tracker.setStatus": () => done(transition("Rejected", "Applied")),
    },
  });
  let before = reads();
  expect(await ctl.edit(GLOBEX, "Notes", "hi")).toEqual({ error: "x" });
  expect(reads()).toBe(before);
  await ctl.move(GLOBEX, "Rejected");
  before = reads();
  await ctl.undo();
  expect(reads()).toBe(before);
});

it("a conflict names the file and reads it", async () => {
  const { ctl, reads } = await open({
    handlers: { "tracker.setStatus": () => failed("Conflict", "x") },
  });
  const before = reads();
  await ctl.move(GLOBEX, "Rejected");
  expect(ctl.toast?.text).toBe(
    "Globex changed in the file. Showing its current status.",
  );
  expect(reads()).toBe(before + 1);
});

it("leaves the read on becoming visible to the app page", async () => {
  let now = Date.now();
  const t = setup({ server: file(), now: () => now });
  await t.ctl.init();
  const show = (state: string) => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue(
      state as DocumentVisibilityState,
    );
    document.dispatchEvent(new Event("visibilitychange"));
  };
  const before = t.calls("tracker.load").length;
  show("hidden");
  now += 60_000;
  show("visible");
  expect(t.calls("tracker.load")).toHaveLength(before);
  vi.restoreAllMocks();
});
