# Stillhunt: low-level design (Excel storage)

Date: 2026-12-22. What to know before changing the code of this feature. Extends the earlier LLDs; where they differ, this file wins. Requirements: [PRD](../prds/2026-12-22-excel-storage.md). Architecture: [HLD](../hlds/2026-12-22-excel-storage.md).

## 1. Rules that must not be broken

1. **Keep what is not ours.** Never rebuild a part from a model. Read the XML tree, change the elements that need it, and call `touch()` on the sheet or `pkg.touch(part)`; an untouched part keeps its bytes. An element or attribute the code does not know is left alone.
2. **A file that opens can be sorted and can take more jobs.** Everything that refers to rows goes through `RefMover` or `SheetMover`, also when nothing moves: `TrackerFile.open` runs both with `RowMove.check`, where `hits` is also true for rows that later jobs will fill (`TrackerFile.reach`). Ask `hits` or `range`, never compare with `last`, or our own save turns the file into one we refuse. `tracker-file.growth.test.ts` adds jobs to a file and reads it after each. A new kind of reference needs its case there and a refusal (`cannotKeep`) for what cannot be kept, or a save would silently point it at other jobs.
3. **Never write a cell or a row number around `TrackerFile`.** `edit`, `addRow`, `sort` and `writeTable` keep the sheet, its references and the cached document in step.
4. **One read, one replace.** A backend method works inside `withFile`. It never keeps a workbook between calls: the file may have changed.
5. **Nothing about a file is queued** (HLD §6). `sh:queue`, `sh:failed` and `pendingWrites` stay empty for an Excel tracker.
6. **`requestPermission` and the file dialogs are the first await of a click handler**, and only `platform/file-picker.ts` calls them. Anything awaited before them uses up the click.
7. **`cannotKeep(what)` is text for the user.** `what` completes "it contains …" and "“name” contains …, which Stillhunt can't keep safely". Plain words, no file-format terms.
8. **The backend type and the stored keys are persisted**: `excel-file`, `sheetId` and `sheetName` in `sh:backend`, the database `stillhunt-files` with the store `handles`.
9. **No runtime dependency** for the file format. The content script never reaches `src/backends/excel`.

## 2. Files

| File | Holds |
| --- | --- |
| `src/backends/excel/ooxml/zip.ts` | `ZipArchive`: reads the directory, unpacks on demand with `DecompressionStream`, checks CRC and size, copies unchanged entries as they are. Limits on the unpacked size. No Zip64. |
| `src/backends/excel/ooxml/xml.ts` | `parseXml`, `writeXml`, `XmlElement`. Text and attributes stay escaped as read. Lookups go by local name. `insert` places a child by a list of names in schema order. |
| `src/backends/excel/ooxml/package.ts` | `XlsxPackage`: parts, relationships, content types, password and old-format detection. Part names are case-folded. |
| `src/backends/excel/ooxml/refs.ts` | `parseRange`, `formatRange`, `parseSqref`, `mapFormula` (every reference of a formula, outside strings, structured references and external links), `shiftFormula`. |
| `src/backends/excel/ooxml/sheet.ts` | `Sheet`: cells by row and column, shared formulas written out, `moveRows`, `revision`. |
| `src/backends/excel/ooxml/styles.ts`, `colors.ts`, `number-format.ts`, `strings.ts` | Cell formats, theme and indexed colours, the text of a number, shared strings. |
| `src/backends/excel/workbook.ts` | `Workbook`: tabs, `table(sheet)` (cached by `revision`), `write`, `addSheet`, `names`, `save`. |
| `src/backends/excel/row-move.ts` | `RowMove` (HLD §4). Pure. |
| `src/backends/excel/move-refs.ts`, `move-sheet.ts` | `RefMover`: formulas, names, charts, pivots. `SheetMover`: areas, links, tables, filter, comments, pictures, and the outright refusals. |
| `src/backends/excel/tracker-file.ts` | `TrackerFile`: `document()`, `edit`, `addRow`, `sort`, `writeTable`. |
| `src/backends/excel/formatting.ts`, `color-rules.ts`, `rule-formula.ts`, `dropdowns.ts`, `look.ts`, `create.ts` | `ensureTabs`, `ensureFormatting`, `updateColorRules`, `excelRuleFormula`, `DropdownList`, `styleHeader`, `newTrackerFile`. |
| `src/backends/excel/file-store.ts` | `FileHandle`, `FileStore` (`version`, `read`, `replace`, `write`), `REASONS`, `asFileProblem`, `refusal`. |
| `src/backends/excel/inspect.ts`, `backend.ts`, `provider.ts` | `inspectFile`, `ExcelBackend`, `excelFileProvider(find)`. |
| `src/platform/file-handles.ts` | `putFile`, `getFile`, `moveFile`, `keepOnlyFile` over IndexedDB. |
| `src/platform/file-picker.ts` | `FileServices` (`supported`, `save`, `open`, `ask`) and `browserFiles`. |
| `src/service/direct-write.ts`, `file-errors.ts` | `writeDirect`, `loadError`. |
| `src/service/tracker-service.ts`, `stale-snapshot.ts`, `connection.ts` | `poll`, `versionOf`, `fileFailed`; `sameVersionSnapshot`; `sameFile`, `keepFile`. |
| `src/ui/shared/files/` | `state.ts` (`fileState`, `placeWord`, `clock`, `ACCESS_ADVICE`), `notes.ts`, `FileNotes.svelte`, `access.svelte.ts`, `watch.ts`. |
| `src/ui/onboarding/excel/` | `excel-steps.ts` (requests, `allowed`, `isRefusal`, `isWithheld`), `NewFileStep.svelte`, `FileProblemStep.svelte`. |
| `src/ui/settings/tracker/` | `FileTrackerSection.svelte`, `DisconnectSection.svelte`, beside the sections of a Google Sheet. |

## 3. File format details

- **Rows and columns**: rows are 1-based, columns 0-based in `Sheet` and `refs.ts`. Document rows (`CellEdit.rowIndex`, sort orders) are 0-based with the header as 0. `RowMove`'s `order[i]` is a data row, 0 = row 2, as `sortOrder` gives it.
- **Dates** are serial numbers with a date format. A cell that already shows a date keeps its format; another gets `yyyy-mm-dd`. Workbooks with the 1904 date system are read and written with its offset.
- **Text** is written as a shared string; a file without that table gets one. A cell keeps its format.
- **Typed cells**: a number in a user's column is shown with the text its format gives (`formatNumber`). A format that is not understood shows the plain number. Cells of the standard columns are not typed cells.
- **Shared formulas**: their text counts from the first cell of the group. So all shared ones of a tab are written out when one of its formulas changes, and those of the main tab whenever rows move. `Workbook.write` writes out a group before its first cell is overwritten (`Sheet.unshare`).
- **Array formulas**: every cell in the array's range counts as a formula cell.
- **References that never need moving**: whole columns, an `OFFSET($A$2,…)` start and `$A$2:INDEX(…)`, which mean "the first job row, whichever job stands there".
- **A list with one job**: `A2:A2`, and `A2:A5` over all jobs, take in a new job; `A2:H2` is one job and follows it.
- **Colour rules and dropdowns**: formulas in them are relative to the first cell of their area. `ruleFormula` keeps relative rows at their distance and moves absolute ones with their jobs.
- **Priorities of conditional formats** are 32-bit numbers over both lists of a tab. The second half of a data bar, in the extension list, has none; it is left out when rules are numbered.
- **Dropdowns** cover 5,000 rows, not the whole column, because some programs store one rule per cell. `repair()` extends ours to all used rows and all names. Excel moves a dropdown whose list is on another tab into the extension list; `dropdowns()` finds it in both places.
- **Filter**: the tab's filter has a hidden name, `_xlnm._FilterDatabase`; `syncFilterName` keeps both equal, else Excel repairs the file.
- **Links**: a cell's web link follows its text in the Link column, and elsewhere only when the text was the link itself.
- **Save**: `Workbook.save` drops the calculation chain (Excel rebuilds it) and, when the file has formulas, sets `fullCalcOnLoad`.
- **The colour rule formula** (`excelRuleFormula`) must be true for the same cells as `matchesSpec`; `rule-formula.test.ts` works both formulas out with `test/helpers/formula.ts`. Array constants are not allowed in a conditional format, and a text in a formula has at most 255 characters. Every read compares the rules with it, so a changed formula needs no new `RULE_VERSION` for Excel files.
- **Versions**: `ExcelBackend.run` returns the version of the bytes it read or wrote and notes it on an error (`at`, `versionOfError`). Do not call `version()` after the work to get it.
- **`FileStore.known`** holds the last version by file id for the worker's lifetime. A new worker reads the file once.

## 4. Service and page details

- **`writeDirect` compares the tracker** it was asked for with the current one inside the chain, so a change made just before a switch fails with `SWITCHED` and never lands in the new file.
- **`addLabels`** runs the formatting pass after the op, as the drain does.
- **`create`** may only be called with a `fileId` from the save dialog: `newTrackerFile` replaces what is in the file.
- **`staleSnapshot`** keeps rows only of the same tracker, and is read-only for every file error.
- **`poll` compares error code and message**, so a problem that stays the same writes no snapshot and pages do not re-render.
- **`createFileAccess`** shows the "Allow on every visit" advice only when the question is still open after 250 ms; Chrome answers at once when it remembers the answer.
- **`fileState` reads `error.message`** of a `FileProblem` as the reason. A new reason goes into `REASONS`.
- **The board after a failed change**: `reloadAfter(error)` skips the read after a file error. A read would replace the message of the failed save with the state of a later look.
- **`allowed` in the job form** is `true` or a promise. Awaiting it for a Google Sheet would delay the submit by a tick and break Enter handling. The draft is saved right after the question is asked, because the question may close the popup.
- **The header cuts a long tracker name** and the controls keep their width (`AppHeader.svelte`); every place that cuts the name has it as `title`.

## 5. Testing notes

- **Build test files with `makeXlsx`** (`test/helpers/xlsx.ts`) or `trackerXlsx` (`test/helpers/excel-backend.ts`, from plain tables). `readTables` and `readRules` read a result afresh. No binary fixtures.
- **`backend.random.test.ts`** runs seeded random work on a file and on `MemoryBackend` and compares the results, row numbers included. Give it more seeds for a while after a change to `RowMove`. Both sides need a `Categories` tab: the reference does not fall back to the seed when it sorts.
- **`FakeFile`** (`test/helpers/file-handle.ts`): `set` is another program's save, `failNext("read" | "write" | "close", name)` a DOM error, `permission` what Chrome answers.
- **`fakeFiles()`** (`test/helpers/services.ts`) is `services.files` for page tests.
- **`TrackerDiskFile`** (`e2e/pages/tracker-file.ts`) uses files of the browser's private file system and stubs only the dialogs and the permission answers. Its state is in `storage.session`, which a browser restart clears.
- **Bring a tab to the front** (`toFront()`) before clicking in an e2e test with several tabs: Chrome draws a background tab once a second and each click waits for two frames.
- **Vitest on a machine with many cores**: `npx vitest run --maxWorkers=5` can be several times faster than the default and avoids false 5 s timeouts.

## 6. Adding to it

- **A new thing that refers to rows** (HLD §4): a case in `RefMover` or `SheetMover`, tests for a sort, an added job, all rows, some rows and one row, and a line in the HLD table.
- **A new file problem**: a reason in `REASONS`, thrown with `fileProblem`. No page change is needed.
- **A new write op**: extension points LLD §3. `writeDirect` needs nothing, because it runs `runOp`.
