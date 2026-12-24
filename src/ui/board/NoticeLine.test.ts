// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { NOW } from "@@/test/helpers/board";
import { excelSnapshot } from "@@/test/helpers/excel-snapshot";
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

  it("site nudge: Allow grants, Not here dismisses", async () => {
    const allowSite = vi.fn(async () => {});
    const siteNotHere = vi.fn(async () => {});
    renderSection(NoticeLine, {
      ctl: ctl({
        notice: {
          kind: "siteNudge",
          text: "LinkedIn is on in your tracker. Allow it in this browser?",
          action: "Allow",
          secondary: "Not here",
          siteId: "linkedin",
        },
        allowSite,
        siteNotHere,
      }),
      rpc: vi.fn(),
    });
    expect(screen.getByText(/LinkedIn is on in your tracker/)).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(allowSite).toHaveBeenCalledWith("linkedin");
    await fireEvent.click(screen.getByRole("button", { name: "Not here" }));
    expect(siteNotHere).toHaveBeenCalledWith("linkedin");
  });

  it("an Excel tracker's problem comes first, with the way to set-up", async () => {
    const onsetup = vi.fn();
    renderSection(NoticeLine, {
      ctl: ctl({
        snapshot: excelSnapshot(["FileProblem", "it can't be changed"]),
        notice: { kind: "invalidSettings", text: "other" },
      }),
      onsetup,
      rpc: vi.fn(),
    });
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByRole("status").textContent).toContain(
      "Can't use “Jobs.xlsx”",
    );
    await fireEvent.click(screen.getByRole("button", { name: "Set up again" }));
    expect(onsetup).toHaveBeenCalledTimes(1);
  });
});
