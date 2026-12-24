// @vitest-environment happy-dom
import { fireEvent, screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { excelSnapshot } from "@@/test/helpers/excel-snapshot";
import { fakeFiles, renderSection } from "@@/test/helpers/services";
import { untilTrue } from "@@/test/helpers/until";
import FileNotice from "./FileNotice.svelte";

const allow = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: "Allow" });

describe("FileNotice", () => {
  it("shows nothing when all is well", () => {
    renderSection(FileNotice as never, { snapshot: excelSnapshot() });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("Allow asks for this file first, then reads it; a second click does not ask twice", async () => {
    const order: string[] = [];
    let answer!: (v: boolean) => void;
    const requestAccess = vi.fn((id: string) => {
      order.push(`ask ${id}`);
      return new Promise<boolean>((r) => (answer = r));
    });
    const rpc = vi.fn(async (m: string) => order.push(m));
    renderSection(
      FileNotice as never,
      { snapshot: excelSnapshot(["FileAccess"]), rpc },
      { files: fakeFiles({ requestAccess }) },
    );
    expect(screen.getByRole("status").textContent).toContain(
      "Allow access to “Jobs.xlsx”",
    );
    void fireEvent.click(allow());
    expect(order).toEqual(["ask f1"]); // within the click
    await untilTrue(() => allow().disabled);
    await fireEvent.click(allow());
    answer(true);
    await untilTrue(() => order.length === 2);
    expect(order).toEqual(["ask f1", "tracker.refresh"]);
    await untilTrue(() => !allow().disabled);
  });

  it("adds the advice only while Chrome shows its own question", async () => {
    const requestAccess = vi.fn(async (_: string, onAsk?: () => void) => {
      onAsk?.();
      return false;
    });
    const rpc = vi.fn(() => Promise.reject(new Error("x")));
    renderSection(
      FileNotice as never,
      { snapshot: excelSnapshot(["FileAccess"]), rpc },
      { files: fakeFiles({ requestAccess }) },
    );
    const text = () => screen.getByRole("status").textContent;
    expect(text()).not.toContain("on every visit");
    await fireEvent.click(allow());
    await untilTrue(() => /“Allow on every visit”, choose it/.test(text()));
    await untilTrue(() => !allow().disabled); // a failed read keeps the notice
  });

  it("any other problem leads to set-up", async () => {
    const onsetup = vi.fn();
    renderSection(FileNotice as never, {
      snapshot: excelSnapshot(["FileProblem", "it can't be changed"]),
      onsetup,
    });
    expect(screen.getByRole("status").textContent).toContain(
      "Can't use “Jobs.xlsx”: it can't be changed. Showing the copy from 14:05.",
    );
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Set up again" }));
    expect(onsetup).toHaveBeenCalledTimes(1);
  });
});
