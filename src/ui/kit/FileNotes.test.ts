// @vitest-environment happy-dom
import { render, screen } from "@testing-library/svelte";
import { expect, it } from "vitest";
import { PRODUCT_NAME } from "@/config";
import FileNotes from "./FileNotes.svelte";

it("lists the three things to know about a tracker file", () => {
  render(FileNotes);
  const notes = screen.getAllByRole("listitem").map((li) => li.textContent);
  expect(notes.map((t) => t?.replace(/\s+/g, " ").trim())).toEqual([
    "Chrome may ask for access to this file again. If it offers “Allow on every visit”, choose it.",
    `Don't edit this file in Excel while you use ${PRODUCT_NAME}. Changes made in both at the same time can be lost.`,
    "On another computer, wait for your cloud storage to finish syncing, then open the same file there.",
  ]);
});
