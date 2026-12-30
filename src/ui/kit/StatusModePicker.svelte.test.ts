// @vitest-environment happy-dom
import { fireEvent, render, screen } from "@testing-library/svelte";
import { expect, it } from "vitest";
import StatusModePicker from "./StatusModePicker.svelte";

it("offers both modes with an example, and hands the choice back", async () => {
  const props = $state({
    value: "history" as "history" | "single",
    examples: { history: "Applied, Offer", single: "Offer" },
  });
  render(StatusModePicker, {
    props: {
      get value() {
        return props.value;
      },
      set value(v) {
        props.value = v;
      },
      examples: props.examples,
    },
  });
  expect(screen.getByRole("group", { name: "Status mode" })).toBeTruthy();
  const history = screen.getByLabelText(/Status history \(several labels\)/);
  const single = screen.getByLabelText(/One status per job/);
  expect(history).toHaveProperty("checked", true);
  expect(screen.getByText("Applied, Offer")).toBeTruthy();
  await fireEvent.click(single);
  expect(props.value).toBe("single");
});
