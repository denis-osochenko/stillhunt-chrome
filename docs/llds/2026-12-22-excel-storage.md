# Stillhunt: low-level design (Excel file storage)

Date: 2026-12-22. What to know before changing the code of this feature. Extends the [initial LLD](2026-12-16-initial.md) and the [extension points LLD](2026-12-19-extension-points.md); where they differ, this file wins. Requirements: [PRD](../prds/2026-12-22-excel-storage.md). Architecture: [HLD](../hlds/2026-12-22-excel-storage.md). Code comments cite the HLD as "excel HLD §n": keep its section numbers stable.

## 1. Rules that must not be broken

All rules of the earlier LLDs hold. In addition:

1. **Nothing of the user's is lost.** A part of the file the code does not understand is copied as it is. A reference it finds and cannot keep right is refused with `FileUnsupported`. There is no third way: never skip a construct silently, never write "best effort".
2. **Refuse on read, not on move.** `checkRows` runs the same planners as `moveRows` with the identity map, on every load and before every edit. A new construct gets a planner that both use, so a file never becomes unusable in the middle of a move.
3. **Plan first, write last.** A planner in `refs/` checks and queues its writes on the plan's context. Nothing touches the workbook until every planner has passed.
4. **A file with nothing out of place is not written.** `Package` tracks which parts changed; call `touch` (or a setter that does) only for a real change. Compare before you set.
5. **`TrackerFile.write` is the only writer.** It compares the stamp with the one of the last `read`, again right before `close()`, and returns false when the file changed. The backend then starts the whole operation again from a fresh read. Never retry with the bytes made from the older copy.
6. **An Excel write never enters `sh:queue`.** `TrackerService.write` sends it to `direct-write.ts` on the serial chain. An op ends as done or failed; there is no pending state for a file.
7. **One place asks Chrome.** `showSaveFilePicker`, `showOpenFilePicker` and `requestPermission` are called only in `src/ui/shared/file-access.ts`, looked up at the moment of the click, and as the first call of the click: an `await` before them loses the user activation. The worker only calls `queryPermission`.
8. **The handle stays in IndexedDB** (`src/platform/file-handles.ts`). It never goes through `runtime` messages or `chrome.storage`, which cannot carry it; RPCs carry the `fileId`.
9. **No Google call for an Excel tracker.** Sign-in checks, the Picker and Drive are reached only from the Google branch of set-up and the Google provider.
10. **The worker has no DOM.** `src/backends/excel-file/` uses its own XML parser, `CompressionStream` and plain strings. No `DOMParser`, no runtime dependency.
11. **Text for people says "file".** A string that names the tracker takes its word from `trackerWord(snapshot)`; the Google texts stay as they are.

## 2. Workbook layer (`src/backends/excel-file`)

| Folder | Holds |
| --- | --- |
| `container/` | `zip.ts` (archive; an unchanged entry keeps its compressed bytes), `xml.ts` (tree parser and serialiser), `package.ts` (parts, relationships, content types, `changed`). |
| `book/` | `workbook.ts` (open, tabs, save, refusals of whole files), `sheet.ts` (rows and cells by index), `cells.ts` (cell values), `styles.ts`, `fill-colors.ts` (theme, indexed colours, tints). |
| `refs/` | `a1.ts`, `formula-tokens.ts`, `formula-refs.ts` (`mapFormula`, `shiftFormula`), `row-map.ts`, `plan.ts` (what planners share), the planners `sheet-ranges.ts`, `links-and-comments.ts`, `names-and-charts.ts`, `shared-formulas.ts`, and `move-refs.ts` (`checkRows`, `moveRows`). |
| `format/` | The text a number shows: `number-format.ts`, `tokens.ts`, `date.ts`. |
| top level | `file.ts` (`TrackerFile`), `errors.ts`, `rules.ts` (colour rules, dropdowns, header style, category paint), `template.ts` and `template-parts.ts` (a new workbook), `document.ts`, `edits.ts`, `backend.ts`, `provider.ts`. |

- **Row and column numbers.** `Sheet` counts rows and columns from 0. `refs/`, `RowMap` and `RowRef.rowNumber` count rows from 1 and columns from 0.
- **The main tab** is the tab `mainTable` of `backends/ops` picks. The job rows are 2 to the last non-blank row; a row holding only styled empty cells is not a job row.
- **Cells.** Text is written as an inline string; the shared string table is only read. An element or attribute the code does not know stays on a changed cell. A date is written as a serial number with a date format; a workbook with `date1904` is 1,462 days apart, on reading and on writing.
- **Colour of a category** is the fill of its cell in column B of `Categories`. `document.ts` puts the hex value in the table so that `backends/ops` sees what it sees for Sheets. Column B is never written as text.
- **Our colour rules** are recognised by their formula, not by a marker. `ourRules` returns their formulas; they are replaced when they differ from the compact form of the current specs, which also covers the long form in a file downloaded from Google Sheets. A user's rule keeps its priority.
- **Strict OOXML and other prefixes.** Elements are matched by local name; new elements take the prefix of their parent.
- **Links.** A hyperlink with a relationship id is a web address: its `location` is the part after `#` and is never read as a cell. Changing the Link cell of a job removes the old hyperlink.
- **Dropdowns** sit in two places: `dataValidations`, where we write them, and `x14:dataValidations` in `extLst`, where Excel moves a list that reads another tab. `rules.ts` reads both. A dropdown is ours only on the Status column (and on the Category column of `Statuses`): the same list on another column is the user's. One entry can cover several columns, so removing ours takes the Status column out of its ranges and keeps the rest.
- **Formula references** are found by a tokeniser, not by a regular expression. A formula it cannot read is an error (`FileUnreadable`), except in a hyperlink location, which people type by hand.
- **Unparsable parts.** VML on the main tab that does not parse is refused when notes or controls sit in it. A part that cannot refer to the tracker tab is not parsed at all.

## 3. Backend

- Each operation is: read the bytes, open the workbook, `checkRows`, run the table operation on `readDocument`, write its edits, move the rows, save, `write`. The bytes are not kept between operations.
- A write that finds the file changed starts again, at most 5 times, then fails with `FileLocked`.
- An error from the workbook layer that is not a `TrackerError` becomes `FileUnreadable` with the original as `cause`.
- The stamp is `lastModified:size`. `lastStamp()` is read after `close()`, so the service's next check does not take our own write for someone else's.
- `provider.inspect` never writes. `provider.create` replaces whatever the picked file held: Chrome's save dialog has asked.

## 4. Service

- `direct-write.ts` runs one write and reads the file again. A `File…` failure stores the last rows as read-only with `error` and `writeFailedAt`; any other failure (a conflict, a duplicate) reads the file again.
- `file-check.ts`: `freshFileSnapshot` answers `maxAgeMs` loads by stamp; `checkFile` is `tracker.check`. After a failed write it reads again on its own only for `FileAccess`, `FileMissing` and `FileNotHere`, because `currentStamp()` throws those while they last. `FileLocked` and `FileReadOnly` stay until the stamp changes or the user refreshes: a look at the file cannot tell that they are over.
- `tracker.check` may be called from extension pages only and returns nothing; pages get the result through the snapshot.
- A new `fileId` means a new tracker for every computer of the profile. Set-up reuses the synced id (`files.adopt`) when the tracker is `FileNotHere` and the picked file has the same name.
- `sh:backend` of an Excel tracker is `{ type, fileId, fileName }`; the codec in `backend-config.ts` is the only reader and writer of those names.
- A new file error needs: a code in `src/errors.ts`, a reason in `excel-file/errors.ts`, and a look at `RECHECKED` in `file-check.ts`.

## 5. Pages

- `fileState(snapshot)` (`src/ui/shared/file-state.ts`) is the one reading of a file snapshot: `ok`, `access`, `problem` or `notHere`. The texts that go with it, the three file notes and `trackerWord` live beside it.
- Set-up: `src/ui/onboarding/google/` and `excel/` hold the steps and flow of one storage each, `steps/` the shared ones. `controller.svelte.ts` owns the state; `excel/excel-flow.ts` gets it through `ExcelDeps`. Google's silent sign-in check runs in `chooseGoogle`, never on mount.
- The popup asks for access inside `beforeSubmit` of the shared job form, before the draft is dropped, so a refusal keeps what was typed.
- The popup's **Set up again** reaches a page that is already open through the `#setup` hash (board HLD §5.3). A connected tracker does not show set-up by itself, so focusing the tab is not enough.
- `watchFile` (`src/ui/app/file-watch.ts`) calls `tracker.check` every second and when the page becomes visible, one call at a time. It is off for a Google Sheet and for `notHere`.

## 6. Testing notes

- `test/fakes/file-handle.ts` has the fake file handle: it holds bytes, counts writes and can fail at each step. `test/helpers/xlsx.ts` builds small workbooks from parts; prefer it over binary fixtures, so a test shows what the file holds.
- `backend.test.ts` runs `runBackendContract`, the same suite as Google Sheets. A difference between the two storages is a bug unless the PRD says so.
- For a new construct in `refs/` write three tests: it follows an insert, it follows a reorder, and the partial case is refused with nothing changed.
- Unit tests have no file dialogs and no IndexedDB: they pass fakes for `HandleStore` and the picker window. The e2e tests replace `showSaveFilePicker` and `showOpenFilePicker` in the page and return handles from the browser's private file system, which IndexedDB stores like real ones.
- `npm run perf` includes a workbook with 2,000 jobs.

## 7. Details that surprise

- Excel limits a formula to 8,192 characters and a text in it to 255. The compact rule searches one joined list of the normalised labels; a label over 200 characters is left out and its rows stay uncoloured.
- An autofilter needs the hidden name `_xlnm._FilterDatabase`; both always span the header to the last job row.
- `calcChain.xml` must go when rows move, or Excel reports a damaged file.
- `queryPermission` can say `granted` for a file that no longer exists; the error comes from `getFile`.
- A folder synced by a cloud client may replace the file with an online-only placeholder; reading it then fails like a locked file.
