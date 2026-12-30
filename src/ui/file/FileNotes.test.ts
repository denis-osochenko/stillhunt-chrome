// @vitest-environment happy-dom
import { PRODUCT_NAME } from "@/config";
import { render, screen } from "@testing-library/svelte";
import { expect, it } from "vitest";
import FileNotes from "./FileNotes.svelte";

it("lists the three notes of excel PRD §4.5", () => {
  render(FileNotes);
  const list = screen.getByRole("list", { name: "Good to know" });
  expect([...list.children].map((li) => li.textContent)).toEqual([
    "Chrome may ask for access to this file again. If it offers “Allow on every visit”, choose it.",
    `Don't edit this file in Excel while you use ${PRODUCT_NAME}. Changes made in both at the same time can be lost.`,
    "On another computer, wait for your cloud storage to finish syncing, then open the same file there.",
  ]);
});
