// @vitest-environment happy-dom
import { tick } from "svelte";
import { cleanup, screen, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderSection } from "../../../test/helpers/services";
import Board from "./Board.svelte";

afterEach(cleanup);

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
  it("an offline first load shows the error with Try again", async () => {
    mountFailing({ code: "Offline", message: "x" });
    const alert = await screen.findByRole("alert");
    expect(alert.querySelector("button")?.textContent).toBe("Try again");
  });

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
