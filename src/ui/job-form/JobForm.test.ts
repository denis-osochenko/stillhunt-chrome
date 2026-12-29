// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WriteOutcome } from "@/service/contract/outcomes";
import { createJobForm } from "./controller.svelte";
import JobForm from "./JobForm.svelte";
import { until } from "@@/test/helpers/until";
import { fakeFileServices } from "@@/test/helpers/services";

afterEach(cleanup);

async function submitWith(outcome: WriteOutcome) {
  const ctl = createJobForm({
    rpc: vi.fn(async () => outcome) as never,
    snapshot: () => null,
    draft: {
      read: async () => null,
      write: async () => {},
      drop: async () => {},
    },
    prefill: { link: "", status: "" },
    files: fakeFileServices(),
  });
  await ctl.init();
  const onDone = vi.fn();
  render(JobForm, { props: { ctl, onDone } });
  await fireEvent.input(screen.getByLabelText("Company"), {
    target: { value: "Acme" },
  });
  await fireEvent.click(screen.getByRole("button", { name: "Add to tracker" }));
  await until(() => expect(onDone).toHaveBeenCalled());
  return onDone;
}

describe("JobForm maxlength", () => {
  it("each field carries the field limit", async () => {
    const ctl = createJobForm({
      rpc: vi.fn() as never,
      snapshot: () => null,
      draft: {
        read: async () => null,
        write: async () => {},
        drop: async () => {},
      },
      prefill: { link: "", status: "" },
      files: fakeFileServices(),
    });
    await ctl.init();
    render(JobForm, { props: { ctl } });
    await fireEvent.click(screen.getByRole("button", { name: "Add a note" }));
    expect(screen.getByLabelText("Company").getAttribute("maxlength")).toBe(
      "200",
    );
    expect(screen.getByLabelText("Title").getAttribute("maxlength")).toBe(
      "200",
    );
    expect(screen.getByLabelText("Link").getAttribute("maxlength")).toBe(
      "2000",
    );
    expect(screen.getByLabelText("Salary").getAttribute("maxlength")).toBe(
      "200",
    );
    expect(screen.getByLabelText("Notes").getAttribute("maxlength")).toBe(
      "5000",
    );
  });
});

describe("JobForm onDone", () => {
  it("a done outcome passes the RowRef the backend returned", async () => {
    const ref = { key: "k1", rowNumber: 5 };
    const outcome: WriteOutcome = { status: "done", result: ref };
    const onDone = await submitWith(outcome);
    expect(onDone).toHaveBeenCalledWith(outcome, ref);
  });

  it("a queued outcome passes null", async () => {
    const outcome: WriteOutcome = {
      status: "queued",
      error: { code: "Offline", message: "x" },
      id: "6f1c2a52-0d4e-4b7a-9a43-2d5f6a1b8c90",
    };
    const onDone = await submitWith(outcome);
    expect(onDone).toHaveBeenCalledWith(outcome, null);
  });

  it("a failed add does not call onDone", async () => {
    const ctl = createJobForm({
      rpc: vi.fn(async () => ({
        status: "failed",
        error: { code: "Forbidden", message: "no" },
      })) as never,
      snapshot: () => null,
      draft: {
        read: async () => null,
        write: async () => {},
        drop: async () => {},
      },
      prefill: { link: "", status: "" },
      files: fakeFileServices(),
    });
    const onDone = vi.fn();
    render(JobForm, { props: { ctl, onDone } });
    await fireEvent.input(screen.getByLabelText("Company"), {
      target: { value: "Acme" },
    });
    await fireEvent.click(
      screen.getByRole("button", { name: "Add to tracker" }),
    );
    await until(() => expect(ctl.status.kind).toBe("failed"));
    expect(onDone).not.toHaveBeenCalled();
  });
});
