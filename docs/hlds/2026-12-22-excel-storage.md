# Stillhunt: high-level design (Excel storage)

Date: 2026-12-22. How the [Excel storage PRD](../prds/2026-12-22-excel-storage.md) is built. Extends the [initial HLD](2026-12-16-initial.md), the [add-page HLD](2026-12-17-add-page.md), the [board HLD](2026-12-18-board.md) and the [extension points HLD](2026-12-19-extension-points.md); where they differ, this file wins. Sections cited as "PRD §n" are in the Excel storage PRD.

## 1. Overview

A tracker is a Google Sheet or an `.xlsx` file on the user's computer. The file is a second storage backend behind the same `TrackerBackend` interface: the table ops, the contract suite, the snapshot and the pages above it are shared. The page picks the file, the worker reads and writes it.

```mermaid
flowchart LR
  Page["Extension page: set-up, board, Settings, popup"] -- "file dialog, permission question (click)" --> Chrome["Chrome"]
  Page -- "store the handle" --> IDB["IndexedDB: file handles by id"]
  Page -- "RPC: create, open, write, poll" --> TS["Worker: TrackerService"]
  TS -- "change, on one chain" --> XB["Excel backend"]
  XB -- "find the handle" --> IDB
  XB -- "read whole, replace whole" --> File["The .xlsx file"]
  TS -- "snapshot" --> Page
```

A save: read the file, apply the op to what is there, move whatever belongs to the moved rows, write the changed parts, replace the file. Nothing is queued.

## 2. Key decisions

| # | Decision | Why |
| --- | --- | --- |
| E1 | The file is opened with Chrome's File System Access API. The handle lives in IndexedDB, in one store that pages and the worker share. | Handles survive a browser restart only there. The worker can use a stored handle, so all storage work stays in the worker. |
| E2 | Only a page calls the file dialogs and `requestPermission`, as the first await of a click. The worker only checks `queryPermission`. | Chrome asks only on a user gesture in a page. |
| E3 | Own code for zip, XML and OOXML (`backends/excel/ooxml`), no library. Parts that are not touched keep their compressed bytes; a touched part is an XML tree that keeps every element, attribute and escape. | Libraries rebuild the workbook from their own model and drop what they do not know (charts, extension lists, comments). PRD §3 promises to keep everything. |
| E4 | A file that a sort could not keep right is refused when it is opened, before any write, with the thing named (§4). | A check at save time would strand a user who already works with the file. |
| E5 | A change is applied at once or it fails; the queue is never used for a file. | PRD §3: the file is the only store. A local file has no rate limit and no offline state that would clear by itself. |
| E6 | Whether the file changed is told by its content (length and CRC-32), read only when its date or size changed. | A cloud client touches the date without changing the content; a date alone would refuse good saves. |
| E7 | The stored config has a random id for the file, not a path. | Chrome never shows the path. The id is in `storage.sync`, so another computer of the profile knows that there is a file and what it is called, but has no handle for it (§5). |
| E8 | An open page asks the worker every second to look at the file. | Chrome has no change event for a file that extensions can use everywhere; the look costs one file stat. |

## 3. The backend (`src/backends/excel`)

`excelFileProvider(find)` is the provider of type `excel-file`; `find` turns an id into a handle. `ExcelBackend` implements every method the same way:

1. `FileStore.read()` gives the bytes and their version.
2. `TrackerFile.open(bytes)` parses the workbook and checks that a save could keep it right (§4).
3. The op from `backends/ops` runs on the document (`TrackerDocument`) and returns edits and an order, or throws and nothing is written.
4. `TrackerFile` writes the edits into the cells and sorts the rows.
5. When a part changed, `FileStore.replace(before, bytes)` checks that the file still has the content of step 1 and replaces it whole. When it does not, the method starts again from step 1, at most four times.

The browser writes to a temporary file and swaps it in on `close()`, so a failure at any point leaves the old file.

**Layers**, each using only the ones above it:

| Layer | Holds |
| --- | --- |
| `ooxml/` | Zip, XML, package parts and relationships, references in formulas, sheet cells, styles, shared strings, theme colours, number formats. Knows nothing of trackers. |
| `workbook.ts` | Tabs as tables of values, and writing a cell. |
| `row-move.ts`, `move-refs.ts`, `move-sheet.ts` | Where rows go in a save and everything that has to follow (§4). |
| `tracker-file.ts` | The workbook as a tracker: main tab, side tabs, formula and typed cells, add, edit, sort. |
| `formatting.ts`, `color-rules.ts`, `dropdowns.ts`, `look.ts`, `create.ts` | Seeds, colour rules, dropdowns, header look, a new file. |
| `file-store.ts`, `inspect.ts`, `backend.ts`, `provider.ts` | The file, the preview, the ops, the provider. |

**The same format.** The main tab is the one named `Tracker`, else the first that is not a side tab. Colours are fills in `Categories` column B, as in a sheet. Colour rules have the same marker and colour the same cells, with a shorter formula (`rule-formula.ts`): Excel does not open a file with a formula over 8,192 characters, and the one for Google Sheets repeats a clean-up of the cell per label. A rule too long even so is left out. Every read tidies the file as PRD §5 says and writes it only when a part changed; a file whose `Company` or `Title` column is missing is not written.

**Ours beside the user's.** New colour rules come after the user's own conditional formats; ours that are already there keep their place. A dropdown of the user's on Status or Category is never touched. Our Status dropdown exists only in single mode, allows other text, and is added only together with a new `Formatting version`, so one the user removed stays away.

## 4. Moving rows

Sorting and adding jobs change which row a job is in. Everything in the workbook that points at a job row has to follow, or the file is refused. The job rows are row 2 to the last row with a company, title, status or update date; what is below them never changes place with a job.

`RowMove` answers where a row goes, for a sort, a new job or both. A new job is written under the last one and then ordered; rows below move down by one only when that row is not free. For a range it has three answers:

| Range | Answer |
| --- | --- |
| One row | Follows the job. |
| All job rows, or more | Stays, and takes in a new job. |
| Some job rows | None: it could not keep pointing at the same jobs. |

Who asks, and what "none" means for it:

| Thing | Over some job rows |
| --- | --- |
| Formulas on every tab, named ranges, charts, pivot sources, linked shapes, sparklines, links to a place in the file | The file is refused: "it contains a chart that shows only some of the job rows". |
| Areas of conditional formats, dropdowns, protected ranges, cell links | Split up: every job takes its part along. |
| Print areas and titles | Left as they are; they describe the page, not the jobs. |
| Comments, notes, one-row pictures, heights and formats of rows | Follow their row. Larger pictures and charts float and stay, also when the jobs grow into their rows; they move only with rows that are pushed down. |
| Tables and the filter from row 1 | Cover all jobs, new ones too. |

The check runs on open with a move of nothing (`RowMove.check`), which walks the same code as a real move. So a file that opens can also be sorted, and it takes any number of new jobs: the check counts the rows that jobs will grow into as job rows. Those go up to the first row under the jobs that is not free. From there on every new job moves the rows below, with all that points at them, so what lies there is never reached. A range of the same rows on several tabs can't move, so only whole columns and the header row are kept.

Refused outright, because their rows cannot change places: cells merged across jobs, array formulas over several jobs, a table that starts below row 1 or has a total row, a pivot table or controls on the main tab, what-if data. Also refused: macros, digital signatures, the change history of a shared workbook.

Formula results are not computed. The file keeps the stored result of every formula, and a full recalculation is asked of the program that opens it next (PRD §5).

## 5. Errors and the state of the file

Four codes in `src/errors.ts` are about files. The first three are **file errors** (`isFileError`): the file itself can't be used, whatever was asked of it.

| Code | When | What the user sees |
| --- | --- | --- |
| `FileAccess` | Chrome has withdrawn access. | The last copy, read-only, with **Allow** (PRD §7.1). |
| `FileProblem` | Missing, in use, not writable, unreadable, no `Company` and `Title`, or content that can't be kept. The message is the reason, as it reads after "Can't use “name”:". | The last copy, read-only, with **Set up again** (PRD §7.2). |
| `FileUnknown` | The profile's file has no handle on this computer. | Set-up, with the name of the file to open (PRD §7.3). |
| `FileRefused` | A picked file can't become the tracker. The message is the whole text. | The refusal in set-up (PRD §4.4). |

- `WorkbookError` is what the format code throws (`password`, `unreadable`, `content`). `file-store.ts` turns it into the reason of a connected file or the refusal of a picked one; those are the only two places with this wording.
- A load of a file that fails with any other error is reported as a `FileProblem` too (`service/file-errors.ts`). There is no retry state: the next look at the file decides.
- Programs save by swapping in a new file. A read that finds the file unreadable or absent tries again twice, 120 ms apart, before it says so.
- The page derives everything from the snapshot with `fileState` (`ui/shared/files/state.ts`): `null`, `access`, `problem` or `unknown`, and the text. The board, the popup, Settings and set-up use the same function.

## 6. The service

**Writes** (`service/direct-write.ts`). `TrackerService.write` branches on the backend kind. For a file it runs the op on the service's one promise chain, so changes are saved one at a time in the order they were made, and the outcome is `done` or `failed`, never `queued`. After a success or a refusal the file is read again, so a conflict shows what the file holds. After a file error the stored copy becomes read-only with the error (`fileFailed`), and the file is not read again at once.

**Freshness.** `version()` is an optional method of a backend. With it, `load({ maxAgeMs })` returns the stored copy when the file still has the version it was made from, whatever its age; without it, age decides. The version is part of the snapshot. It is always that of the content the snapshot was made from, never one asked for afterwards: a change made in between is then found by the next look.

```mermaid
sequenceDiagram
  participant P as Page
  participant S as TrackerService
  participant F as File
  loop every second while the page is open
    P->>S: tracker.poll
    S->>F: date and size (content when they changed)
    alt same version, or the same problem
      S-->>P: nothing
    else changed
      S->>F: read, tidy
      S-->>P: new snapshot
    end
  end
```

After a failed save the stored copy keeps the version of its rows, and after a failed read it has the version of the content that could not be used. So the message stays until the file changes or somebody asks for a read, and is not wiped by the next look. A file that could not be read at all has no version, and the next look tries again.

**Connection.** `create` writes the new tracker into the file of the save dialog; `open` runs as for a sheet. The same file opened again (same type and name as the current one) keeps the current id, so the profile's other computers stay connected. Handles of other files are forgotten after a create, an open and a disconnect.

**Storage.** `sh:backend` (`storage.sync`) holds `{ type: "excel-file", sheetId: <id>, sheetName: <file name> }`, the same shape as for a sheet. The handles are in the IndexedDB database `stillhunt-files`, store `handles`, keyed by the id.

| RPC | Callers | Does |
| --- | --- | --- |
| `tracker.poll` | page | Looks at the file and reads it only when it changed. Nothing for a Google Sheet. |
| `tracker.create { type, fileId }` | page | `fileId` is required for `excel-file`. |
| `tracker.inspect { type, fileId }` | page | The preview, for either type. Needs read access only. |

## 7. Pages

**Shared** (`ui/shared/files/`): the state and its texts, the notes of PRD §4.5, the **Allow** action (`createFileAccess`) and the watcher (`watchTrackerFile`). `platform/file-picker.ts` is the only code that opens a file dialog or asks for permission; pages get it as `services.files`.

**Set-up** starts at the storage step. The step machine stays in `controller.svelte.ts`; what is special to a storage lives in `onboarding/google/` and `onboarding/excel/`. A file is stored under a new id as soon as it is picked, inspected with read access, and Chrome is asked for write access when it turns out to be a tracker or on **Use this file**. When Chrome withholds even reading, the question comes first. After a switch from a sheet to a file, set-up signs out of Google; a failure there does not undo the switch.

**Settings** shows `settings/tracker/FileTrackerSection` and `DisconnectSection` for a file, and `StorageSection` and `AccountSection` for a sheet.

**Board.** `noticeOf` puts the two file notices first. After a file error a move or an edit is taken back on screen and the board does not ask for another read.

**Popup.** The form is there at once from the last copy, and the file is read behind it. **Add to tracker** asks for access as part of the click. A file problem replaces the form.

**Job sites.** Pages show the last copy without a warning when access was withdrawn; the button then opens the board. An unknown file reads as "Set up tracker".

**Wording.** Texts that name the storage take it from the snapshot (`placeWord`: "file" or "sheet"). Buttons and links that open a sheet are not rendered for a file, because `sheetUrl` is null.

## 8. Privacy

No request goes to Google while the tracker is a file: the Google client is only called by the Google provider, and no page checks the sign-in unless Google Sheets is chosen. The file never leaves the computer through the extension. No new permission is in the manifest; access to the one file is a grant by the user in Chrome's dialog.

## 9. Testing

- **Contract**: `backends/excel/backend.test.ts` runs the shared backend suite over an in-memory file, plus the cases only a file has.
- **Format**: unit tests per `ooxml` module. Test files are built part by part in `test/helpers/xlsx.ts`, not with the code under test, so a mistake cannot cancel itself out.
- **Service and pages**: file handles are fakes (`test/helpers/file-handle.ts`, `fake-idb.ts`); each page has an `*.excel.test.ts`.
- **End to end** (`e2e/excel.spec.ts`): the real browser with real file handles from its private file system; only the two dialogs and Chrome's answers are replaced. Covers PRD M1, M3 to M6 and M9 to M14.
- **By hand** (PRD §13): a file opened and edited in Excel, and Chrome's own questions.

## 10. Accepted risks

- Between the last version check and the swap another program can still save; its change is then lost. The window is a few milliseconds, and PRD §3 puts simultaneous use outside the promise.
- Chrome slows timers of hidden pages, so a page in the background may notice a change later than 2 s. It reads the file when it comes back into view.
- Two different files of the same name in different folders are taken for the same tracker when one is opened after the other. The id then stays, and other computers of the profile keep the file they have.
- A save dialog that names an existing file empties it before Stillhunt sees it; the form says so (PRD §4.3).
