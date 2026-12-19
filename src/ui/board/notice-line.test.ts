// @vitest-environment happy-dom
import { cleanup, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderSection } from "../../../test/helpers/services";
import type { BoardController } from "./controller.svelte";
import NoticeLine from "./NoticeLine.svelte";

afterEach(cleanup);

const ctl = (over: object) =>
  ({
    snapshot: null,
    notice: null,
    loadError: null,
    refresh: vi.fn(),
    ...over,
  }) as unknown as BoardController;

describe("NoticeLine", () => {
  it("does not throw for a load error that is undefined", () => {
    renderSection(NoticeLine, {
      ctl: ctl({ loadError: undefined }),
      rpc: vi.fn(),
    });
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("offers Try again for a first load that failed", () => {
    renderSection(NoticeLine, {
      ctl: ctl({ loadError: new Error("boom") }),
      rpc: vi.fn(),
    });
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});
