// @vitest-environment happy-dom
import { render, screen } from "@testing-library/svelte";
import { expect, it } from "vitest";
import { FILE_NOTES } from "@/ui/shared/tracker-words";
import FileNotes from "./FileNotes.svelte";

it("FileNotes lists the three notes of Excel PRD §4.5", () => {
  render(FileNotes);
  expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
    ...FILE_NOTES,
  ]);
  expect(FILE_NOTES).toHaveLength(3);
});
