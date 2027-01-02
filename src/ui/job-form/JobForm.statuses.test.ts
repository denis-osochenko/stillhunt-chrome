// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SEED_CATEGORIES } from "@/tracker/categories";
import { createJobForm } from "./controller.svelte";
import JobForm from "./JobForm.svelte";
import { snap } from "@@/test/helpers/popup";
import { must } from "@@/test/helpers/must";
import {
  addStatus,
  openStatus,
  pickStatus,
  statusField,
  statusShown,
} from "@@/test/helpers/picker";

afterEach(cleanup);

async function mount() {
  const s = snap();
  must(s.schema).categories = [...SEED_CATEGORIES];
  const rpc = vi.fn(async () => ({ status: "done", result: null }));
  const ctl = createJobForm({
    rpc: rpc as never,
    snapshot: () => s,
    draft: {
      read: async () => null,
      write: async () => {},
      drop: async () => {},
    },
    prefill: { link: "", status: "" },
  });
  await ctl.init();
  const onlist = vi.fn();
  render(JobForm, { props: { ctl, duplicateHint: "", onlist } });
  await fireEvent.input(screen.getByLabelText("Company"), {
    target: { value: "Acme" },
  });
  return { ctl, rpc, onlist };
}

const note = () => screen.queryByText(/^New status\./);

describe("JobForm status field", () => {
  it("shows the status picker and says when its list opens and closes", async () => {
    const { onlist } = await mount();
    expect(screen.getByLabelText("Status")).toBe(statusField());
    expect(statusShown()).toBe("Saved");
    await pickStatus("Applied");
    expect(statusShown()).toBe("Applied");
    expect(onlist.mock.calls).toEqual([[true], [false]]);
  });

  it("notes a new status, tied to the field, and writes nothing yet", async () => {
    const { rpc } = await mount();
    expect(note()).toBeNull();
    await addStatus("Phone screen", "Add Phone screen under Applied");
    expect(statusShown()).toBe("Phone screen");
    const text = must(note() ?? undefined);
    expect(text.textContent).toBe(
      "New status. It joins your list under Applied when you add the job.",
    );
    expect(text.closest("[role=status], [aria-live]")).toBeNull();
    expect(statusField().getAttribute("aria-describedby")).toBe(text.id);
    expect(rpc).not.toHaveBeenCalled();
    await pickStatus("Applied");
    expect(note()).toBeNull();
    expect(statusField().hasAttribute("aria-describedby")).toBe(false);
  });

  it("Enter in the open picker picks and does not add the job", async () => {
    const { rpc, ctl } = await mount();
    const box = await openStatus();
    await fireEvent.input(box, { target: { value: "Phone screen" } });
    // A browser would submit the form unless the key is claimed.
    expect(await fireEvent.keyDown(box, { key: "Enter" })).toBe(false);
    expect(ctl.form.status).toBe("Phone screen");
    expect(rpc).not.toHaveBeenCalled();
    await fireEvent.click(
      screen.getByRole("button", { name: "Add to tracker" }),
    );
    expect(rpc).toHaveBeenCalledWith("tracker.insertRow", {
      company: "Acme",
      title: "",
      status: "Phone screen",
      newUnder: "In progress",
    });
  });
});
