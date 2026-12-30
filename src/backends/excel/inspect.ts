import { previewOf } from "../ops/preview";
import type { TrackerPreview } from "../types";
import type { Book } from "./book";

/** Describes what opening the file as a tracker would add. A file that cannot be changed is refused elsewhere, never previewed as read-only. */
export function inspectBook(book: Book): TrackerPreview {
  return {
    ...previewOf(book.main.title, book.doc.tables.main, book.sides),
    canEdit: true,
  };
}
