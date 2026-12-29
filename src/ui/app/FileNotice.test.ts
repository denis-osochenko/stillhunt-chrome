// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeFileServices, renderSection } from "@@/test/helpers/services";
import { until } from "@@/test/helpers/until";
import type { FileState } from "@/ui/shared/file-state";
import FileNotice from "./FileNotice.svelte";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const state = (over: Partial<FileState> = {}): FileState => ({
  kind: "access",
  name: "Jobs.xlsx",
  reason: "",
  at: "14:02",
  ...over,
});

const EVERY_VISIT =
  "If Chrome offers “Allow on every visit”, choose it and Chrome won't ask again.";

function mount(s: FileState, allow = async () => true) {
  const order: string[] = [];
  const files = fakeFileServices({
    allow: vi.fn(async () => {
      order.push("allow");
      return allow();
    }),
  });
  const props = {
    file: s,
    fileId: "f1",
    onsetup: vi.fn(),
    refresh: vi.fn(async () => void order.push("refresh")),
  };
  renderSection(FileNotice as never, props, { files });
  return { ...props, files, order };
}

const text = () => screen.getByRole("status").textContent?.replace(/\s+/g, " ");

describe("FileNotice without access", () => {
  it("asks for access to the named file; Allow allows and then refreshes", async () => {
    const p = mount(state());
    expect(text()).toContain(
      "Allow access to “Jobs.xlsx” to see the latest copy and make changes.",
    );
    expect(screen.queryByText("Set up again")).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(p.files.allow).toHaveBeenCalledWith("f1");
    await until(() => expect(p.order).toEqual(["allow", "refresh"]));
  });

  it("does not refresh when access is refused", async () => {
    const p = mount(state(), async () => false);
    await fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    await Promise.resolve();
    expect(p.refresh).not.toHaveBeenCalled();
  });

  it("adds the every-visit advice only while Chrome's question is open for 300 ms", async () => {
    vi.useFakeTimers();
    let answer: (v: boolean) => void = () => {};
    mount(state(), () => new Promise<boolean>((r) => (answer = r)));
    await fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    await vi.advanceTimersByTimeAsync(299);
    expect(text()).not.toContain(EVERY_VISIT);
    await vi.advanceTimersByTimeAsync(1);
    expect(text()).toContain(EVERY_VISIT);
    answer(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(text()).not.toContain(EVERY_VISIT);
  });

  it("says why when asking fails", async () => {
    mount(state(), async () => {
      throw new Error("no gesture");
    });
    await fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    await until(() =>
      expect(screen.getByRole("alert").textContent).toContain("Something"),
    );
  });
});

describe("FileNotice for a file problem", () => {
  const problem = (at: string) =>
    state({ kind: "problem", reason: "another program is using it", at });

  it("gives the reason, the copy's time and Set up again", async () => {
    const p = mount(problem("14:02"));
    expect(screen.getByRole("alert").textContent).toContain(
      "Can't use “Jobs.xlsx”: another program is using it. Showing the copy from 14:02.",
    );
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
    await fireEvent.click(screen.getByRole("link", { name: "Set up again" }));
    expect(p.onsetup).toHaveBeenCalledTimes(1);
  });

  it("claims no copy when there is none", () => {
    mount(problem(""));
    expect(screen.getByRole("alert").textContent).not.toContain("Showing");
    expect(screen.getByRole("link", { name: "Set up again" })).toBeTruthy();
  });
});
