# Stillhunt: low-level design (Excel file storage)

Date: 2026-12-22. What to know before changing the Excel backend, the `.xlsx` code or the parts of the service and the pages that deal with a local file. Extends the earlier LLDs; where they differ, this file wins. Architecture: [HLD](../hlds/2026-12-22-excel-storage.md). Requirements: [PRD](../prds/2026-12-22-excel-storage.md).

## 1. Rules that must not be broken

1. **What we do not understand, we keep.** `backends/xlsx` edits the parsed XML in place and serialises only parts that changed. Never rebuild an element from a model, never drop an unknown attribute or child, never reorder. What cannot be kept is refused by `compat.ts`, on read, with nothing written.
2. **A new kind of reference is either moved or refused.** Anything in a workbook that can point at a job's cell must go through `moveReferences` (or a check in `compat.ts`). An unknown one left alone is silent corruption after a sort.
3. **Only `TrackerFile.replace` writes the file.** It writes Chrome's swap file, compares the stamp as late as possible and closes. Nothing else calls `createWritable`.
4. **A read writes only when something was out of place.** `ExcelBackend.run` saves when `book.pkg.dirty()`. Code that runs on `load` must therefore compare before it sets: a function that always "sets the right value" makes every read a write, and two computers on a synced folder then rewrite the file at each other.
5. **Never queue a change to a local file** (HLD §2 E4). `TrackerService.write` branches on `BackendHandle.local` before the queue; `drain.ts` discards an entry that meets a local tracker.
6. **The dialogs and `requestPermission` come first in a click.** Chrome drops the click's right to ask after the first long wait. `FileServices.prepare` reads the handle ahead, so the click handler has nothing to await before the question.
7. **`backends/` imports neither `platform/` nor `service/`** (lint zone). `excel/file.ts` declares the part of the handle it needs; `platform/local-file.ts` has its own wider type. `stampOf` and `stampOfFile` must stay the same formula: the page compares its stamp with the worker's.

## 2. Files

| File | Holds |
| --- | --- |
| `src/backends/xlsx/zip.ts` | `readZip`, `writeZip`: an entry nobody changed is copied compressed, byte for byte. |
| `src/backends/xlsx/xml.ts` | `parseXml`, `serializeXml` and element helpers. Keeps prefixes, order and whitespace; refuses a DOCTYPE. |
| `src/backends/xlsx/xml-order.ts` | The schema's element order for worksheets, workbooks and styles; `ensureChild`, `insertInOrder`. |
| `src/backends/xlsx/package.ts` | `XlsxPackage`: parts, content types, relationships, `dirty()`, `save()`. |
| `src/backends/xlsx/workbook.ts` | `Workbook`: tabs, `addSheet`, defined names, date system, `save()` (drops the calculation chain, sets `fullCalcOnLoad`). |
| `src/backends/xlsx/sheet.ts` | `Sheet`: cells, formulas (a shared one as each cell reads it), rows, column styles and widths. |
| `src/backends/xlsx/styles.ts`, `colors.ts`, `num-format.ts`, `shared-strings.ts` | Cell formats, theme and indexed colours, numbers and dates as Excel shows them, texts. |
| `src/backends/xlsx/a1.ts`, `formula-refs.ts` | Cell and area names; the references inside a formula, with their position in the text. |
| `src/backends/xlsx/row-map.ts` | `RowMap`: old row to new row, the last job row, and how an area follows. |
| `src/backends/xlsx/row-moves.ts`, `references.ts` | `moveRows`: moves the rows and everything that points at them; `moveReferences` with a `Report` is the same walk used as a check. |
| `src/backends/xlsx/rules.ts`, `filter.ts`, `links.ts` | Colour rules, dropdowns, the filter, a hyperlink's target. |
| `src/backends/xlsx/compat.ts` | `incompatibility`: names the first thing that cannot be kept. |
| `src/backends/excel/file.ts` | `TrackerFile`: read, replace, stamps. |
| `src/backends/excel/document.ts` | `openWorkbook`, `readTracker`: workbook to `TrackerDocument`. |
| `src/backends/excel/last-job.ts` | `lastJob`: which rows are jobs and which are the user's lines below them. |
| `src/backends/excel/edits.ts` | Cell edits, sorting, adding a job, writing side tabs. |
| `src/backends/excel/formatting.ts` | Colour rules, dropdowns and the Formatting version. |
| `src/backends/excel/create.ts`, `inspect.ts` | A new file; the look at a picked file. |
| `src/backends/excel/backend.ts`, `provider.ts` | `ExcelBackend`, `excelProvider(handles)` with `local: true`. |
| `src/backends/excel/problems.ts` | Every message about a file, and `Unusable`. |
| `src/platform/local-file.ts` | The handle store in IndexedDB; the dialogs, the access question and the stamp (`browserFiles`). |
| `src/service/stale-snapshot.ts` | The snapshot of a tracker that cannot be read or saved. |
| `src/ui/shared/file-access.svelte.ts` | What a page does about the file's state: the notice, **Allow**, noticing changes. |
| `src/ui/shared/tracker-words.ts` | "file" or "sheet" in the UI's texts. |
| `src/ui/onboarding/excel/` | The Excel steps of set-up. |

## 3. How a call runs

`ExcelBackend.run(change)` is the only path: read the bytes, parse (or reuse the parsed workbook when the bytes are equal), `readTracker`, run `change` on the workbook, and save if the package is dirty. When the file changed meanwhile it starts again, three times at most, then reports that another program is using it.

- `change` may run several times. It must not keep state outside the workbook.
- A change that throws half-way leaves a dirty workbook, so `run` drops the parsed copy. Do not cache a `Workbook` anywhere else.
- A `Tracker` is a view: after an edit that adds a tab or moves rows, take a new one with `readTracker(book, false)` (`false` skips the compatibility check, which already ran).
- `load` calls `parseDocument` before it writes anything, so a file without `Company` and `Title` is reported and left alone.

## 4. Things that surprise

**Rows**

- *The last job.* Rows after the last one that holds a job stay below the jobs (HLD §7). `lastJob` in `last-job.ts` decides. A row is a total line when it has a formula over several rows above it, or one worked out from another total line (`=F6*12`), and is not a job all the same. A row with such a formula is a job when it has both a company and a title, or one of them with a status or a real date; a cell that is itself such a formula counts as empty. The label of a total can therefore stand in any column. A row without such a formula is a job as soon as it has a company, a title, a status or a date.
- *A formula can name the jobs without a cell.* `SUM(Table1[Salary])` and `SUM(Salaries)` are totals as `SUM(F2:F9)` is; `nameRefs` finds those words, `formulaRefs` only cells. Inside the table the same formula is a calculated column, not a total. A row taken for a job by mistake is not harmless: the user's table then grows over the total.
- *Whole ranges grow, partial ones are refused.* `A2:A10` that ends at the last job becomes `A2:A11` when a job is added. `A2:A5` of ten jobs cannot follow a sort, so the file is refused as soon as it is opened, not at the first move.
- *One cell can mean a place.* `C2` in `=C2` is a job's cell; in `OFFSET(C2,…)` or `C2:INDEX(…)` it is where a range starts. `FormulaRef.anchor` tells them apart, and `ReferenceMover.target` keeps an anchor in the first job row where it is. `range` marks `C2:C2`, which covers all jobs while there is only one; `$A$2:$F$2` does too in a name or on another tab (`FormulaPlace`).
- *A blank row can belong to something.* A new job takes the row under the last job, unless a note, a link or a formula is about that row (`isReferredTo`).
- *A tracker without jobs.* `A2`, `$A$2:$A$500`, `OFFSET($C$2,…)` and the area of a dropdown or colour rule then mean the jobs to come (`ReferenceMover.awaited`). They stay at row 2 when the first job is added, also when a leftover note or other content makes the backend insert a row; the dropdown of `Status` depends on it. An area moves with its content instead when every cell of it holds something, such as a list of options beside the jobs; one filled column (a prepared formula, a total) is not enough. A single cell that a formula reads in its own row stays with the formula, so `A2:INDEX(…)` in a total that stands in row 2 before the first job follows the total. Always moved with their rows are merged cells and array formulas: `RowMap.area` itself knows nothing of this rule.
- *Relative references on another tab.* A formula on another tab that reads the jobs row by row (a colour rule `Tracker!$A2`) cannot follow either and is refused.
- *Pictures* stay in place when rows move, as in Excel.

**Formulas and rules**

- `parseSqref` throws on a text it cannot read, and files do hold `#REF!` there. Catch it: such an area covers nothing and is kept as it is (`references.ts`, `rules.ts`).
- Dropdowns and colour rules exist in two forms: plain, and in an `extLst` with the `x14` prefix, which Excel uses when the source is on another tab. `dropdowns()` returns both; change them only through it.
- Excel calls a file damaged when a formula is longer than 8,192 characters or a text in it longer than 255. `formatting.ts` splits a colour rule with many statuses into several and leaves out a status too long to compare. The same limit makes a cell text over 32,767 characters a refused change.
- Colour rules are recognised by the marker in the formula (`isOurFormula`), shared with Google Sheets. A user's own rules are never touched.
- A deleted dropdown does not come back on a read; only a changed Formatting version adds it again.

- A tracker can hold a hyperlink for every job. Work on a tab's relationships goes through `XlsxPackage.retarget` once per tab; looking one up per link makes a save take seconds.
- A hyperlink follows a cell's text only where the text is the address: the `Link` column, or a cell whose old text was one. A linked title keeps its link when it is edited (`retargetLink`).

**Files**

- A file made by another program may have no `styles.xml`, no shared strings, absolute relationship targets, a prefix on every element or a missing `dimension`. `Styles` is added only when a style is needed, so opening such a file does not make it dirty.
- A workbook may count dates from 1904; `readTracker` shifts them. `Sheet` returns raw serials.
- A cell's shown text comes from `num-format.ts` for the user's own numbers and dates only. The tracker's date columns are read as serials.
- Another program can replace the file between `getFile` and `arrayBuffer`: Chrome then throws `NotReadableError`, and `TrackerFile.read` tries once more.
- Parts are parsed when they are needed, so damage in one can show in the middle of a change. `contentError` turns whatever is thrown while working on a workbook into a file problem; nothing about a file may reach the user as an unknown error.
- After `close` the file is saved, even when it cannot be looked at any more: `TrackerFile.replace` then returns an empty stamp instead of failing.
- Two saves within one tick of the clock with the same size have the same stamp. The comparison of bytes before reuse covers reading; the save's own check cannot see such a change.

**States**

- `isFileState` (`errors.ts`) names the three file states (HLD §9). A snapshot with one is `readOnly`, and `canWrite` hides the controls.
- A failed save publishes its error and the page does not read again by itself. A read would succeed at once in many cases and the reason would vanish before it was seen.
- For a local tracker `SchemaInvalid` is published as `FileProblem`: a missing column is one more thing wrong with the file.
- A change to a file is never queued, so the popup keeps its draft until the add is `done`. With Google Sheets the draft goes before the call, because from then on the queue has the row.
- A panel field with unsaved text is sent when it is left, even while the file cannot be used: the answer is the reason the user needs.
- `configChanged` runs after this worker's own changes to `sh:backend` too. It compares the config with the shown snapshot and reads nothing when they name the same tracker.
- `file-access.svelte.ts` polls the stamp once a second and compares it with the snapshot's `fileStamp`, so every path that publishes a loaded snapshot must carry it. It acts once per stamp: a file in a lasting bad state is not read every second.

## 5. Tests

- **`xlsx` unit tests** build small packages from raw parts with `rawBook` (`test/helpers/workbook.ts`); use it to show what happens to something Stillhunt never writes. `workbook.files.test.ts` runs over files written by another program in `test/fixtures/excel/`: `tracker.xlsx` (columns in another order, shared formulas, a comment, rich text, a data bar, dropdowns, a total line, a named range, a picture, a tab with formulas over the jobs) and `applications-1904.xlsx` (other column names, dates from 1904, no side tabs). They were written with the npm package `exceljs`, which is not a dependency; a new fixture is made outside the repository and holds made-up jobs only.
- **`excel` tests** run `runBackendContract` over `FakeFileHandle` (`test/fakes/excel/file-handle.ts`), which replaces the file only at `close` and can fail at any step or change the file during a save. `test/helpers/excel-tracker.ts` builds a tracker's bytes and reads tables and colour rules back.
- **Every new thing in a file** needs two tests: it survives a status change that moves its row, and a read that changes nothing leaves the bytes equal.
- **Pages and service**: `tracker-service.local.test.ts` for the saved-or-failed rule, `test/helpers/file-handle.ts` for the page side.
- **End to end**: a handle from the origin private file system stands in for the dialogs; a Playwright browser cannot answer Chrome's own dialogs and access question. Those, and the file in Excel itself, are checked by hand (PRD §13).
