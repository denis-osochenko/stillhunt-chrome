# Stillhunt: low-level design (Excel file storage)

Date: 2026-12-22. What to know before changing the Excel tracker code. Requirements: [Excel storage PRD](../prds/2026-12-22-excel-storage.md). Architecture and the reasons behind it: [Excel storage HLD](../hlds/2026-12-22-excel-storage.md). Extends the earlier LLDs; where they differ, this file wins.

## 1. Rules that must not be broken

1. **A part of the workbook is written again only if it was edited.** `Package.root(part)` is for reading; call `Package.edit(part)` before changing an element. An edit without it is lost; an `edit` without a change makes every read write the file.
2. **References move before the rows do.** `moveJobs` in `rows.ts` runs `References`, then `JobTab`, then `Grid.moveRows`. Shared formulas are worked out from the place their cells still have.
3. **What cannot be kept right is refused on opening.** `Workbook.open` runs both classes with `stay(last)`, a move that moves nothing. A new kind of reference goes into `References.run` or `JobTab.run`, so the check and the move can never differ. The refusal must not depend on the order of the rows.
4. **Never change the user's own rules, formats and styles.** Our colour rules carry the marker of `src/tracker/formulas.ts`; our dropdowns are the ones that read column A of `Statuses` or `Categories`. Styles are only ever added to the lists of `styles.xml`.
5. **A read with nothing to do must not write.** After `tidy()`, saving and reading again, `tidy()` must leave `edited` false. `new-workbook.test.ts` and `workbook.test.ts` hold this. A page notices every write by the file's time and asks for a read, so a tidy that never settles writes for ever.
6. **The backend uses only `getFile`, `createWritable`, `queryPermission` and `name` of a file handle** (PRD §14.3). Only a page may call `requestPermission` or open a dialog, inside a click and before the first `await` on anything slow.
7. **A failed change drops the cached workbook.** `ExcelBackend` keeps the parsed file while its bytes are the same and it was not edited.
8. **Direct writes skip the queue** (`src/service/direct-write.ts`). A file error of a save is published as it is; no read follows, because it could succeed and hide the reason.

## 2. The file format

`src/backends/excel/xlsx/` knows the file format and nothing about trackers.

| File | Holds |
| --- | --- |
| `zip.ts` | Reads and writes the package. An untouched entry keeps its compressed bytes. |
| `xml.ts` | A lossless tree: attributes and text stay as the source wrote them until they are set. `put` adds a child in the order the format asks for. |
| `package.ts` | Parts, relationships and content types. |
| `refs.ts` | References alone and in formulas. `mapFormula` changes references and leaves the rest of the text as it is. |
| `cell-values.ts`, `grid.ts` | Values of cells; rows and cells of a tab, also where the file leaves out their positions. |
| `styles.ts`, `number-format.ts`, `colours.ts` | Fills, dates and formats; the text a number shows; theme, palette and tint. |
| `book.ts` | Tabs, shared strings and the date system. |
| `sheet-order.ts` | The order of the parts of a worksheet. Excel calls a file with another order damaged. |
| `problem.ts` | The file errors as clauses. |

Things that surprise:

- Positions (`r`) of rows and cells are optional, and any element can have a prefix. Look elements up by `name`, never by `tag`; make new ones with `XmlElement.make`, which takes over the prefix.
- There are two variants of the format with different namespaces, and no file may mix them. `Package.variant` gives the names a new part or relationship has to use.
- A cell without a style uses entry 0 of the lists in `styles.xml`, so a list made by us begins with the plain entries.
- The address of a web link is its relationship plus, after a `#`, its `location`.
- `date1904` moves every date by 1,462 days. `tables.ts` and `rows.ts` convert; everything between uses the 1900 numbers.
- Excel keeps a dropdown or colour rule that names another tab in `extLst`, with the formula in `xm:f` and the range in `xm:sqref`. `rules.ts` and `references.ts` look in both places.
- VML drawings (the boxes of comments, old form controls) are not always well-formed XML and are changed as text.
- A formula holds at most 8,192 characters, a quoted text 255, a cell 32,767. A file over a limit counts as damaged.

## 3. The tracker in the workbook

| File | Holds |
| --- | --- |
| `tables.ts` | The workbook as a `TrackerDocument`. Colours of categories are the fills of column B. |
| `rows.ts` | Cell edits, a new job, the order of the rows. |
| `moves.ts` | `RowMove`: where rows go, and what that means for a range. |
| `references.ts` | Everything that names job rows: formulas, rules, names, charts, sparklines, pivot sources, form controls. |
| `job-tab.ts` | Everything attached to them: merges, tables, the filter, links, comments, pictures. Also the content that is always refused. |
| `side-tabs.ts` | The Statuses, Categories and Settings tabs, and headers. |
| `rules.ts` | Our colour rules and dropdowns. |
| `workbook.ts` | One read of the file and the changes to it: `open`, `tidy`, `sort`, `bytes`. |
| `new-workbook.ts` | The file of a new tracker. |
| `file.ts` | Reading and replacing the file, and Chrome's errors as ours. |
| `backend.ts`, `provider.ts` | `ExcelBackend` and `excelProvider(handles)`. |

- **The last row of the list** is the last row with a value anywhere, so notes under the list are sorted with the jobs, as in Google Sheets.
- **A new job** is written into the first free row below the list, where the user may have prepared formulas, and is then moved to its place. It counts as the first one among equals. A row with a comment, link or merge attached is not free.
- **A change sorts; only a read tidies.** `insertRow`, `setStatus`, `undoStatus` and a new Updated on sort in the same write. Tabs, colours and dropdowns are put right by `load()` and `ensureFormatting()`; the service reads after every save.
- **A dropdown the user took off** comes back only when the labels or colours change (`Formatting version`) or with `ensureFormatting()`.
- **Our colour rules** are compared with what the labels ask for on every read, not by the version alone, because Excel splits rules when rows are cut and pasted.
- **A reference is judged without looking at the length of the list** where the list could grow into it (`References.exact`): a file that opens must not be refused after a few more jobs. `References.running` handles the ranges that run down the list.
- **Rules in the job tab** (`References.onJobs`): a part without `$` is written for the first cell of the range. On one row it means a fixed cell, on several rows a place that walks along, so the two are never moved alike.
- **Jobs that share Company and Title** (HLD E12): `readDocument` sets `twins`, and `parseDocument` then gives them keys from `src/tracker/twins.ts`: name, digest of the content, and `#1/2` for rows with the same content. So `ref.key` is not always `rowKey(company, title)`: compare names with `jobName(ref.key)`. After a change, use the reference in the answer; the old key finds nothing, except through `ExcelBackend.became`, which knows this worker's own changes.
- **Formula cells** are never written: a Status that is a formula refuses the change, an Updated on that is one is left out of it.

## 4. Pages and service

| File | Holds |
| --- | --- |
| `src/platform/file-handles.ts` | The references to files in IndexedDB, shared by pages and worker. |
| `src/platform/tracker-file.ts` | `TrackerFiles`: dialogs, permission, stamp. The browser's functions are looked up at the click. |
| `src/ui/shared/file-watch.ts` | The look at the file every second. It asks for one read for each change, never in a loop. After a failed save it leaves the state that is shown alone, so the notice stays. |
| `src/ui/shared/file-problem.ts` | `fileProblem(snapshot)`: which notice a page shows. |
| `src/ui/onboarding/excel/` | The set-up steps for a file. The tracker they start from can become known late (`found` in `src/ui/onboarding/controller.svelte.ts`). |
| `src/service/direct-write.ts` | A change that is saved now or has failed. |
| `src/ui/board/state/controller.svelte.ts` | With each new snapshot the open card and Undo follow their job to its new key (`followJob`), before anything is drawn: the panel and the text typed in it stay. |
| `src/ui/board/panel/CardPanel.svelte` | Edits of a file go one after another (`next`), so an edit never carries a name that a failed save took back. |

A new file error needs a code in `src/errors.ts` (and in `isFileError`), a clause in `problem.ts` and, if Chrome reports it, a line in `file.ts`.

## 5. Tests

- `test/fakes/excel/workbook.ts` builds small workbooks from cells and raw XML; `test/fakes/excel/file.ts` is a file another program can change and that can fail at each step.
- `backend.contract.test.ts` runs the contract every backend passes. `backend.perf.test.ts` holds the half second of PRD §3 with 2,000 jobs.
- `e2e/excel.spec.ts` drives the built extension. `e2e/pages/excel-files.ts` replaces the dialogs and Chrome's permission in the pages and the worker; the product has no switch for tests.
- Nothing here opens a file in Excel or Google Sheets. After a change to what is written, do the checks of PRD §13 by hand.
