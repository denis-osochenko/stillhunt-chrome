// @vitest-environment happy-dom
import { tick } from "svelte";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { boardRows, NOW, snap } from "@@/test/helpers/board";
import { reduceMotion } from "@@/test/helpers/motion";
import { renderSection } from "@@/test/helpers/services";
import Board from "./Board.svelte";

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  location.hash = "";
  reduceMotion();
  await fakeBrowser.storage.local.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
describe("before and after the first load", () => {
  it("shows empty outlines until the first load ends", async () => {
    const never = new Promise<never>(() => {});
    renderSection(
      Board as never,
      {},
      {
        rpc: (() => never) as never,
        snapshots: { read: () => never, subscribe: () => () => {} } as never,
      },
    );
    await waitFor(() =>
      expect(document.querySelectorAll(".outline").length).toBe(4),
    );
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("a failed first load shows the error with Try again, which re-runs the load", async () => {
    const s = snap(boardRows());
    let fail = true;
    const rpc = vi.fn(async () => {
      if (fail) throw { code: "Offline", message: "x" };
      return s;
    });
    renderSection(
      Board as never,
      {},
      {
        rpc: rpc as never,
        snapshots: {
          read: async () => null,
          subscribe: () => () => {},
        } as never,
      },
    );
    const alert = await screen.findByRole("alert");
    expect(
      within(alert).getByRole("button", { name: "Try again" }),
    ).toBeTruthy();
    fail = false;
    await fireEvent.click(
      within(alert).getByRole("button", { name: "Try again" }),
    );
    await screen.findByText("4 jobs · 14:05");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(rpc.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});

const must = <T>(v: T | undefined | null, what: string): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};

function mountFailing(error: unknown, props: Record<string, unknown> = {}) {
  const rpc = vi.fn(async () => {
    throw error;
  });
  renderSection(Board as never, props, {
    rpc: rpc as never,
    snapshots: { read: async () => null, subscribe: () => () => {} } as never,
  });
  return rpc;
}

describe("board first-load failure (PRD §4)", () => {
  it("NotConfigured shows nothing: the shell switches to set-up", async () => {
    const rpc = mountFailing({ code: "NotConfigured", message: "x" });
    await waitFor(() => expect(rpc).toHaveBeenCalled());
    await must(rpc.mock.results[0], "rpc call").value.catch(() => {});
    await tick();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(document.querySelectorAll(".outline").length).toBeGreaterThan(0);
  });

  it("onunconfigured is called once for NotConfigured and not for Offline", async () => {
    const some = vi.fn();
    const rpc = mountFailing(
      { code: "NotConfigured", message: "x" },
      { onunconfigured: some },
    );
    await waitFor(() => expect(some).toHaveBeenCalledTimes(1));
    await must(rpc.mock.results[0], "rpc call").value.catch(() => {});
    await tick();
    expect(some).toHaveBeenCalledTimes(1);
    cleanup();
    const other = vi.fn();
    const rpc2 = mountFailing(
      { code: "Offline", message: "x" },
      { onunconfigured: other },
    );
    await screen.findByRole("alert");
    await must(rpc2.mock.results[0], "rpc call").value.catch(() => {});
    await tick();
    expect(other).not.toHaveBeenCalled();
  });
});
