// @vitest-environment happy-dom
import { render, screen } from "@testing-library/svelte";
import { describe, expect, it } from "vitest";
import type { BoardController } from "./state/controller.svelte";
import Toasts from "./Toasts.svelte";

const show = (drag: BoardController["drag"]) =>
  render(Toasts, {
    props: {
      ctl: {
        toast: { id: 1, text: "Moved Acme to Offer", undo: null },
        drag,
      } as unknown as BoardController,
    },
  });
const layer = () => screen.getByRole("status");

describe("Toasts", () => {
  it("shows the message", () => {
    show(null);
    expect(layer().textContent).toContain("Moved Acme to Offer");
    expect(layer().classList.contains("away")).toBe(false);
  });

  it("gets out of the way during a drag: it would cover the drop zones below it", () => {
    show({ key: "acme" } as BoardController["drag"]);
    // Still in the page: a message that appears again is not read out twice.
    expect(layer().textContent).toContain("Moved Acme to Offer");
    expect(layer().classList.contains("away")).toBe(true);
  });
});
