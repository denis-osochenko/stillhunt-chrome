// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, expect, it, vi } from "vitest";
import { snippet } from "@@/test/helpers/kit";
import ChoiceCard from "./ChoiceCard.svelte";

afterEach(cleanup);
const props = (over = {}) => ({
  id: "x",
  title: "Excel file",
  onclick: vi.fn(),
  children: snippet("<span>A file.</span>"),
  ...over,
});
const described = (el: Element) =>
  (el.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent?.trim());

it("is a button named by its title and described by tag and text", async () => {
  const p = props({ tag: "Recommended" });
  render(ChoiceCard, { props: p });
  const card = screen.getByRole("button", { name: "Excel file" });
  expect(described(card)).toEqual(["Recommended", "A file."]);
  await fireEvent.click(card);
  expect(p.onclick).toHaveBeenCalledTimes(1);
});

it("without a tag describes the text only; can be disabled", () => {
  render(ChoiceCard, { props: props({ disabled: true }) });
  const card = screen.getByRole("button", { name: "Excel file" });
  expect(card).toHaveProperty("disabled", true);
  expect(described(card)).toEqual(["A file."]);
});
