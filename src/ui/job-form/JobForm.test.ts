// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WriteOutcome } from "../../service/outcomes";
import { createJobForm } from "./controller.svelte";
import JobForm from "./JobForm.svelte";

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
  });
  await ctl.init();
  const onDone = vi.fn();
  render(JobForm, { props: { ctl, onDone } });
  await fireEvent.input(screen.getByLabelText("Company"), {
    target: { value: "Acme" },
  });
  await fireEvent.click(screen.getByRole("button", { name: "Add to tracker" }));
  await vi.waitFor(() => expect(onDone).toHaveBeenCalled());
  return onDone;
}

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
    });
    const onDone = vi.fn();
    render(JobForm, { props: { ctl, onDone } });
    await fireEvent.input(screen.getByLabelText("Company"), {
      target: { value: "Acme" },
    });
    await fireEvent.click(
      screen.getByRole("button", { name: "Add to tracker" }),
    );
    await vi.waitFor(() => expect(ctl.status.kind).toBe("failed"));
    expect(onDone).not.toHaveBeenCalled();
  });
});
