// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { NOW } from "@@/test/helpers/board";
import { reduceMotion } from "@@/test/helpers/motion";
import { fakeFiles, renderSection } from "@@/test/helpers/services";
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

  it("file access: Allow asks for the file's access and reads it again", async () => {
    const requestAccess = vi.fn(async () => true);
    const refresh = vi.fn();
    renderSection(
      NoticeLine,
      {
        ctl: ctl({
          snapshot: { source: { name: "Jobs.xlsx", id: "f1" } },
          notice: {
            kind: "fileAccess",
            text: "Allow access to “Jobs.xlsx” to see the latest copy and make changes.",
            action: "Allow",
          },
          refresh,
        }),
        rpc: vi.fn(),
      },
      { files: fakeFiles({ requestAccess }) },
    );
    expect(screen.getByText(/Allow access to “Jobs.xlsx”/)).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(requestAccess).toHaveBeenCalledWith("f1");
    expect(refresh).toHaveBeenCalled();
  });

  it("file access refused: nothing is re-read and the notice stays", async () => {
    const requestAccess = vi.fn(async () => false);
    const refresh = vi.fn();
    renderSection(
      NoticeLine,
      {
        ctl: ctl({
          snapshot: { source: { name: "Jobs.xlsx", id: "f1" } },
          notice: {
            kind: "fileAccess",
            text: "Allow access to “Jobs.xlsx”.",
            action: "Allow",
          },
          refresh,
        }),
        rpc: vi.fn(),
      },
      { files: fakeFiles({ requestAccess }) },
    );
    await fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(refresh).not.toHaveBeenCalled();
    expect(screen.getByText(/Allow access to “Jobs.xlsx”/)).toBeTruthy();
  });

  it("file problem: Set up again re-enters set-up", async () => {
    const onSetUpAgain = vi.fn();
    renderSection(NoticeLine, {
      ctl: ctl({
        notice: {
          kind: "fileProblem",
          text: "Can't use “Jobs.xlsx”: it was moved, renamed or deleted.",
          action: "Set up again",
        },
      }),
      rpc: vi.fn(),
      onSetUpAgain,
    });
    expect(
      screen.getByText(/Can't use “Jobs.xlsx”: it was moved/),
    ).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Set up again" }));
    expect(onSetUpAgain).toHaveBeenCalled();
  });

  it("the file's Allow is not the site nudge's: no site call without a siteId", async () => {
    const allowSite = vi.fn();
    renderSection(NoticeLine, {
      ctl: ctl({
        snapshot: { source: { name: "Jobs.xlsx", id: "f1" } },
        notice: {
          kind: "fileAccess",
          text: "Allow access to “Jobs.xlsx”.",
          action: "Allow",
        },
        allowSite,
      }),
      rpc: vi.fn(),
    });
    await fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(allowSite).not.toHaveBeenCalled();
  });
});
