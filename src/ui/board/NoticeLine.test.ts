// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from "@testing-library/svelte";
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

  it("a file notice: Allow asks for the file, Set up again hands over to the app", async () => {
    const allowFile = vi.fn(async () => {});
    const onsetup = vi.fn();
    const notice = (kind: string, action: string) =>
      renderSection(NoticeLine, {
        ctl: ctl({
          notice: { kind, text: "About the file", action },
          allowFile,
        }),
        onsetup,
        rpc: vi.fn(),
      });
    notice("fileAccess", "Allow");
    await fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(allowFile).toHaveBeenCalledTimes(1);
    cleanup();
    notice("fileProblem", "Set up again");
    await fireEvent.click(screen.getByRole("button", { name: "Set up again" }));
    expect(onsetup).toHaveBeenCalledTimes(1);
    expect(allowFile).toHaveBeenCalledTimes(1);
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
});
