# Stillhunt: low-level design (Excel file storage)

Date: 2026-12-22. What to know before changing the Excel backend or anything that treats a file and a sheet differently. Extends the earlier LLDs; where they differ, this file wins. Architecture: [Excel file storage HLD](../hlds/2026-12-22-excel-storage.md). Requirements: [PRD](../prds/2026-12-22-excel-storage.md).

## 1. Rules that must not be broken

1. **What we do not understand is kept.** Never rebuild a part from a model. Change the XML tree of a part in place and call `book.touch(part)`; an untouched part is copied as its stored bytes.
2. **Refuse rather than damage.** Anything that points at rows of the tracker tab is either moved in `references.ts` or refused with `cannotKeep("<what>")` before a byte is written. The text after "it contains" is shown to the user.
3. **A read of a clean file writes nothing.** Each step of `tidy` compares first. A step that always touches a part would rewrite the user's file every second.
4. **Every save passes the stamp it read.** `LocalFile.write(bytes, null)` is for the empty file of a new tracker only.
5. **Only the worker reads or writes the file; only `platform/tracker-files.ts` opens dialogs and asks for access.** Files are used through `getFile`, `createWritable`, `queryPermission` and `requestPermission` alone (PRD §14.3).
6. **`requestAccess` is the first call of a click handler.** An `await` before it loses the click, and Chrome refuses to ask.
7. **A direct tracker never touches the queue.** `write` branches on `handle.direct` before `queue.push`.
8. **No link to the file.** Chrome cannot open it. A new link to the sheet is built with `sheetUrl(snapshot)`, which is null for a file.
9. **"sheet" in a text about the tracker comes from `trackerNoun(snapshot)`** or a `sheet`/`file` pair such as `NOTES` in `panel-text.ts`.

## 2. Files

| File | Holds |
| --- | --- |
| `src/backends/excel/zip.ts` | `Zip`: read, replace, add, remove, write. Checks CRC-32; refuses zip64, encryption and more than its cap of unpacked bytes. |
| `src/backends/excel/xml.ts` | `XmlElement`, `parseXml`, `writeXml`. Raw text and attribute values are kept until changed. Refuses a DTD. |
| `src/backends/excel/workbook.ts` | `Workbook`: parts, relations, content types, `addSheet`, `SHEET_ORDER`, `insertInOrder`; tells a password from an unreadable file. |
| `src/backends/excel/worksheet.ts` | `Worksheet`: cells as a table, single-cell writes, shared formulas, the date systems. |
| `src/backends/excel/styles.ts` | `Styles`: fills, formats, differential formats; `formatNumber`. |
| `src/backends/excel/refs.ts` | `mapRefs` over the references of a formula, `sqref` lists, bounds. |
| `src/backends/excel/row-move.ts` | `RowMove` (old row → new row), `SteadyRows` (refuses what a later sort could tear). |
| `src/backends/excel/references.ts` | `moveRows`: finds everything in the workbook that points at the rows. |
| `src/backends/excel/reference-mover.ts` | `ReferenceMover`: rewrites one formula, rule, area, link or name for a `RowMove`. |
| `src/backends/excel/compatible.ts` | `checkCompatible`: what no move can keep; run on every read. |
| `src/backends/excel/tracker-file.ts` | `TrackerFile`: the tabs as `TrackerDocument`, `writeCells`, `writeHeader`, `writeSide`, `arrange`, `checkReferences`, `save`. |
| `src/backends/excel/tidy.ts` | `addMissing`, `updateFormatting`, `sortRows`, `tidy`. |
| `src/backends/excel/color-rules.ts`, `dropdowns.ts`, `provision.ts` | Our colour rules, our list validations, the parts of a new workbook. |
| `src/backends/excel/local-file.ts` | `LocalFile`: read, write, stamp; maps `DOMException` names to reasons. |
| `src/backends/excel/backend.ts`, `provider.ts` | `ExcelBackend`; `excelProvider(handles)` with `create`, `inspect`, `claim`, `release`. |
| `src/platform/file-handles.ts`, `tracker-files.ts` | The handle store; the dialogs and the permission question. |
| `src/service/direct.ts` | `storedCopy`, `stampOnFailure`, `sameFailure`, `refusedByFile`, `failedSave`. |
| `src/ui/file/` | What every view says about a file: `text.ts`, `notes.ts`, `watch.ts`, `FileNotice.svelte` (Allow, Set up again), `FileNotes.svelte`. |
| `src/ui/onboarding/storage/` | `StorageStep`, `NewFileStep`, `FileAccessStep`, `excel-flow.ts`. |
| `src/ui/onboarding/shared/` | What the step folders share: `StatusModeField.svelte`, `status-examples.ts`, `focus.ts`. |
| `src/ui/settings/FileSection.svelte`, `DisconnectSection.svelte` | The Tracker section of a file, and what stands in for Account. `CloseButton.svelte` is shared with `StorageSection`. |
| `src/ui/kit/ChoiceCard.svelte` | The large choice button of set-up. Its accessible name is the title only. |

## 3. Workbook details

- **Order of elements.** Excel calls a worksheet with its children in another order damaged. Add them with `insertInOrder`, never `push`.
- **Empty lists.** An empty `dataValidations`, `conditionalFormatting` or `extLst` is also "damaged"; remove the element with its last child.
- **Prefixes.** A file may use a prefix for the main namespace (`<x:row>`). Compare `local` names and create children with `make`, which copies the parent's prefix.
- **Two homes for a dropdown.** Excel stores a list that points at another tab in `dataValidations` or in the extension list; `dropdowns.ts` reads both.
- **Dates.** `date1904` shifts every date by 1,462 days. Go through `Worksheet`.
- **Every save** removes `calcChain.xml`, which Excel rebuilds and reports as damage when it is out of date, and sets `fullCalcOnLoad`.
- **Shared formulas** are written out before a move: their cells are relative to a master that may go elsewhere.
- **Array-valued `ref`s** (`sqref`) are split when their rows part; a range in a formula cannot be, so it is refused.
- **`SteadyRows` is used when a file is chosen** (`checkReferences`): it refuses a range over some of the jobs although nothing moves yet. During use `RowMove` refuses only a move that tears it.
- **`OFFSET`** counts places from its first argument, so a cell of the first job there stays on row 2; a relative reference to the formula's own row follows it; a later job is refused.
- **Rules** (colour rules, validations): references of a rule for one row follow the jobs they name, like a cell's formula. In a rule for several rows, relative references stay relative and wrap at the sheet's edge as in Excel.
- **`location` of a link** is a place in the workbook only without a relation id. With one it is the fragment of a web address. LibreOffice keeps inner links as relations with the target `#Tab!A1`.
- **Tab names in formulas** are compared unescaped (`names`), in the raw text of a part after `unescapeXml` (`mentions`): a part may spell `Ü` as `&#220;`.
- **References over several tabs** need not name the tracker tab, so `moveOtherTabs` also looks into a part that has any (`spansTabs`).
- **Side tab titles** that belong to a chart sheet or to the tracker tab itself are refused, since a second tab with that name would damage the file.
- **Style 0** is the look of every cell without a style. `Styles.seed` creates it, the base lists and the two reserved fills in a file that has none, before anything of ours is added.
- **The main tab** is the one named `Tracker`, else the first tab.

## 4. Service details

- `load({ maxAgeMs })`: for a direct tracker `maxAgeMs > 0` means "the stored copy will do if the file is unchanged"; the number itself is not used.
- `check()` goes through `load`, so it joins a read that is already running.
- `writeDirect` counts waiting writes (`directWaiting`); only the last one, or a failed one, reloads.
- `refusedByFile` tells an error about the file from one about the row; `isFileProblem(code)` in `errors.ts` lists the codes. After such an error `publishRefusal` first reads the file when the stored copy is of another version (an earlier change of a quick run skipped its reload, or another program saved).
- `TrackerError.fileStamp` is the version whose contents caused the error; `ExcelBackend` sets it. Never ask for the stamp after a failure: another program may have finished the file by then, and the check would never read it.
- `fileStamp` always names the version the snapshot's rows were read from. Never put a newer stamp on older rows: the check would keep them.
- `connection.ts` claims the id after `ensureSchema` and stores the config after the claim; a refused file leaves the current tracker connected.
- `fakeBrowser` has no IndexedDB: tests pass `memoryHandles()` (`test/helpers/excel-service.ts`) or `fakeIndexedDb()`.

## 5. UI details

- **Job form.** `allow` in `JobFormDeps` runs inside the click. It returns null, not a promise, when there is nothing to ask: a promise would delay the add for Google Sheets too. The draft is stored before the question, because Chrome's question may close the popup.
- **Row keys.** `ref.key` names one card, also among rows with the same company and title (HLD §4.7), and may change with every write to such a row: use the key the write returns. Compare `jobKey(key)` with `rowKey(…)` to ask whether two rows are the same job.
- **`FileNotice`** renders nothing unless `fileState` has something to say. On the board it comes before every notice of the board PRD.
- **App shell.** For a stored Excel snapshot the first call is `tracker.refresh`, not `tracker.load`. `FileNotHere` counts as unconfigured in `router.ts`.
- **Onboarding.** `current` (the snapshot in use) decides the switch texts, the sign-out at the end and the start step. A refused file is `ui.refused`, shown on the choice step; other errors use the error step.

## 6. Testing notes

- `test/helpers/xlsx.ts`: `buildXlsx({ sheets, … })` writes a workbook from plain data plus raw XML for the parts a test is about; `readXlsx(bytes)` reads it back through our own reader and gives raw parts.
- `test/helpers/excel-tracker.ts`: `trackerDisk(main, book, opts)`, a tracker of three jobs on a `FakeDisk`.
- `test/helpers/formula-eval.ts` evaluates the few functions our colour rules use, so a rule is tested by what it paints.
- `test/helpers/excel-snapshot.ts`: a snapshot of an Excel tracker with a given problem.
- `FakeDisk`: `replace(bytes)` is another program saving; `fail.<step>` names the `DOMException` the next calls throw; `beforeSave` runs once between the read and the swap; `writes` counts finished saves (assert it for rule 3).
- `e2e/pages/excel-files.ts` replaces the dialogs and the two permission calls in every extension page and the worker; the answers live in `storage.session`. The handles, reads and writes are Chrome's own.

## 7. Known gaps

- A reference built from text (`INDIRECT("Tracker!A5")`) cannot be seen and is not moved.
- Pictures and shapes placed over a job's row stay where they are when rows move. Their links are kept.
- The stamp cannot tell two versions of the same size saved in the same millisecond.
- A save between the stamp comparison and the swap by another program is overwritten; PRD §3 warns the user about using both at once.
- `formatNumber` covers the common formats. Others show the plain number.
