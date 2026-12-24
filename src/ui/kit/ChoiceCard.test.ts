// @vitest-environment happy-dom
import { fireEvent, render, screen } from "@testing-library/svelte";
import { createRawSnippet } from "svelte";
import { describe, expect, it, vi } from "vitest";
import ChoiceCard from "./ChoiceCard.svelte";

const text = (html: string) => createRawSnippet(() => ({ render: () => html }));
const base = {
  id: "c",
  title: "Excel file",
  icon: text("<g></g>"),
  children: text("<span>On your computer.</span>"),
};

describe("ChoiceCard", () => {
  it("is a button named by its title and described by its text", async () => {
    const onclick = vi.fn();
    render(ChoiceCard, { props: { ...base, tag: "Recommended", onclick } });
    const card = screen.getByRole("button", { name: "Excel file" });
    expect(card.textContent).toContain("Recommended");
    expect(
      document.getElementById(card.getAttribute("aria-describedby") ?? "")
        ?.textContent,
    ).toBe("On your computer.");
    await fireEvent.click(card);
    expect(onclick).toHaveBeenCalledTimes(1);
  });

  it("can be disabled, and has no tag unless given one", () => {
    render(ChoiceCard, {
      props: { ...base, disabled: true, onclick: () => {} },
    });
    const card = screen.getByRole<HTMLButtonElement>("button");
    expect(card.disabled).toBe(true);
    expect(card.querySelector(".tag")).toBeNull();
  });
});
