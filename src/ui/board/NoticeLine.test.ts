// @vitest-environment happy-dom
import { cleanup, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { NOW } from "@@/test/helpers/board";
import { reduceMotion } from "@@/test/helpers/motion";
import { renderSection } from "@@/test/helpers/services";
import type { BoardController } from "./state/controller.svelte";
import NoticeLine from "./NoticeLine.svelte";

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
describe("NoticeLine", () => {
  const ctl = (over: object) =>
    ({
      snapshot: null,
      notice: null,
      loadError: null,
      refresh: vi.fn(),
      ...over,
    }) as unknown as BoardController;

  it("does not throw for a load error that is undefined", () => {
    renderSection(NoticeLine, {
      ctl: ctl({ loadError: undefined }),
      rpc: vi.fn(),
    });
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});
