// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ALLOW_TIP, type FileProblem } from "@/ui/shared/file-problem";
import { until } from "@@/test/helpers/until";
import FileNotice from "./FileNotice.svelte";

afterEach(cleanup);

const ACCESS: FileProblem = { kind: "access", text: "No access.", reason: "" };
const PROBLEM: FileProblem = { kind: "problem", text: "Broken.", reason: "x" };

function mount(problem: FileProblem, answer: Promise<boolean>) {
  const props = {
    problem,
    id: "f1",
    files: { request: vi.fn(() => answer) },
    onGranted: vi.fn(),
    onSetUpAgain: vi.fn(),
  };
  render(FileNotice, { props });
  return props;
}

const allow = () => screen.getByRole("button", { name: "Allow" });
const tip = () => screen.getByRole("status").textContent?.includes(ALLOW_TIP);

describe("FileNotice", () => {
  it("Allow asks for access inside the click, shows the tip, then reads again", async () => {
    let grant!: (v: boolean) => void;
    const p = mount(ACCESS, new Promise((r) => (grant = r)));
    expect(tip()).toBe(false);
    allow().click();
    expect(p.files.request).toHaveBeenCalledWith("f1");
    await until(() => expect(tip()).toBe(true));
    expect(p.onGranted).not.toHaveBeenCalled();
    grant(true);
    await until(() => expect(p.onGranted).toHaveBeenCalledTimes(1));
    expect(tip()).toBe(false);
  });

  it("a refusal keeps the tip and reads nothing", async () => {
    const p = mount(ACCESS, Promise.resolve(false));
    await fireEvent.click(allow());
    await until(() => expect(tip()).toBe(true));
    expect(p.onGranted).not.toHaveBeenCalled();
  });

  it("a problem offers Set up again", async () => {
    const p = mount(PROBLEM, Promise.resolve(true));
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Set up again" }));
    expect(p.onSetUpAgain).toHaveBeenCalledTimes(1);
    expect(p.files.request).not.toHaveBeenCalled();
  });
});
