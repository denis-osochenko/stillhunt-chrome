// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  controllerRows,
  controllerSnap,
  createControllerSetup,
  failed,
  GLOBEX,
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

async function moved(code: "Conflict" | "FileProblem", message: string) {
  const t = setup({
    handlers: { "tracker.setStatus": () => failed(code, message) },
  });
  t.state.server = controllerSnap(controllerRows(), {
    backend: "excel-file",
  });
  await t.ctl.init();
  const loads = t.calls("tracker.load").length;
  await t.ctl.move(GLOBEX, "Rejected");
  return { t, loads: t.calls("tracker.load").length - loads };
}

it("a move that meets a change in the file says so and re-reads", async () => {
  const { t, loads } = await moved("Conflict", "x");
  expect(t.ctl.toast?.text).toBe(
    "Globex changed in the file. Showing its current status.",
  );
  expect(loads).toBe(1);
});

it("a move the file could not take goes back, with the reason, and is not followed by a read", async () => {
  const { t, loads } = await moved("FileProblem", "it can't be changed");
  expect(t.ctl.toast?.text).toBe(
    "Can't use the tracker file: it can't be changed.",
  );
  expect(t.ctl.rows.find((r) => r.ref.key === GLOBEX)?.status).toEqual([
    "Applied",
  ]);
  expect(loads).toBe(0);
});
