# Stillhunt: low-level design (Excel file storage)

What to know before changing the code of this feature. Extends the earlier LLDs; where they differ, this file wins. Requirements: [PRD](../prds/2026-12-22-excel-storage.md). Architecture: [HLD](../hlds/2026-12-22-excel-storage.md).

## 1. Rules that must not be broken

1. **A save keeps what is not Stillhunt's.** Change XML in place and `touch()` the part; never rebuild a part from the model. An untouched ZIP entry is copied raw.
2. **Whatever can name a row of the main tab must be in the reference walk** (`references.ts` and the files it calls), both to check and to move. A new kind of content is either rewritten there or refused.
3. **Refuse before writing.** `checkKeepable` runs on every read and write before anything changes, and a file without `Company` and `Title` is written only by `ensureSchema`.
4. **A read writes only when something is out of place.** Writing an already tidy file loops with the outside-change check and upsets cloud sync.
5. **Every write goes through `writeContent` with the stamp that was read**, so another program's save is never overwritten unseen.
6. **Ask Chrome for the file first thing in the click.** `requestPermission` needs the user's activation; the worker can never ask.
7. **No Google request with an Excel tracker.** No token, no Picker, no sign-in text.
8. **Pickers are looked up at call time** and the product has no test switch (PRD §14.3).
9. A file state reaches the pages as a read-only snapshot with an error code. Show it through `ui/files/file-state.ts`; do not invent a second flag.

## 2. Files

| File | Holds |
| --- | --- |
| `src/backends/excel/backend.ts` | `ExcelBackend`: read, check, run the table operation, save. |
| `src/backends/excel/provider.ts` | `excelProvider(openHandle)`: create, get, inspect. |
| `src/backends/excel/create.ts` | The new tracker file. |
| `src/backends/excel/file.ts` | The handle interface, the file errors and their wording, read, stamp and write. |
| `src/backends/excel/zip.ts`, `xml.ts`, `package.ts` | ZIP entries, a lossless XML tree, and the OOXML package with its relationships and content types. |
| `src/backends/excel/workbook.ts`, `sheet.ts`, `styles.ts`, `number-format.ts`, `refs.ts` | The workbook model: tabs, shared strings, cells, styles, date formats and A1 references. |
| `src/backends/excel/tidy.ts`, `rules.ts`, `formulas.ts` | Sorting, colour rules, dropdowns, header style, filter and side tabs; the formulas of the colour rules as Excel takes them. |
| `src/backends/excel/references.ts`, `sheet-refs.ts`, `formula-refs.ts`, `part-refs.ts` | The reference walk: check and move. |
| `src/backends/excel/links.ts` | The hyperlink of a cell that is written over. |
| `src/service/direct-write.ts` | A write that is saved at once or fails. |
| `src/platform/file-handles.ts`, `file-pickers.ts` | The handle store; the pickers and the permission calls. |
| `src/ui/files/` | What the pages share: the pickers as one service (`tracker-files.ts`), the file's state and texts, the outside-change watch, the notes. |
| `src/ui/onboarding/storage/` | The storage choice, the new-file form and the access-refused step. |
| `src/ui/settings/ExcelTrackerSection.svelte` | The Tracker section of an Excel tracker. |

## 3. Gotchas

- Excel stores dates as numbers. A cell is a date by its number format; writing a date sets one when the cell has none.
- A hyperlink's `location` names cells of this file only when the link has no relationship; with one it is the fragment of the web address and is never rewritten.
- A hyperlink is separate from its cell's text. In the `Link` column it follows the new text, or goes when that is no web address; elsewhere it follows only if the old text spelled it.
- Shared formulas of the main tab are written out per cell before rows move, because their cells move apart.
- A colour rule's formula is relative to the first cell of its range, so it shifts when that row changes.
- The save dialog empties an existing file as soon as it is picked; the form warns about it because the code cannot.
- `canWrite(snapshot)` is false for every file state. The popup still shows its form for `FileAccess`, and asks for the file in the click.
- Vitest runs with `isolate: false`: a test that fakes a picker or IndexedDB restores it.

## 4. Testing

- `test/fakes/fake-file.ts` is a file handle in memory: permission, failures by `DOMException` name, and a hook between write and close.
- `test/helpers/excel-files.ts` builds tracker files from tables and reads them back; `test/helpers/xlsx-parts.ts` builds packages from raw XML for content Stillhunt does not write itself.
- `test/helpers/services.ts` has `fakeTrackerFiles` and `pickedFile` for the pages.
