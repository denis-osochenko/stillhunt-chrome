# Stillhunt: high-level design (Excel file storage)

How the [Excel storage PRD](../prds/2026-12-22-excel-storage.md) is built. Extends the [initial HLD](2026-12-16-initial.md) and the later HLDs; where they differ, this file wins. Sections cited as "PRD §n" are in the Excel storage PRD.

## 1. Overview

An `.xlsx` file on the user's computer is a second storage backend next to Google Sheets. The service, the write outcomes, the snapshot and the pages are shared; what differs is where the tables come from, that nothing is queued, and that a page has to ask Chrome for the file.

```mermaid
flowchart LR
  Page["Extension page: set-up, board, settings, popup"] -- "file picker, permission (click)" --> Chrome["Chrome"]
  Page -- "handle under a random id" --> DB["IndexedDB sh-files"]
  Page -- "RPC with the id" --> TS["Worker: TrackerService"]
  TS --> EB["ExcelBackend"]
  EB -- "read the handle" --> DB
  EB -- "getFile and createWritable" --> File["the .xlsx file"]
  EB --> Ops["backends/ops: the table operations"]
```

## 2. Key decisions

- **Own OOXML editor, no spreadsheet library.** A save keeps everything that is not Stillhunt's (PRD §5). Libraries rebuild the workbook from their own model and drop what they do not know. The editor changes only the XML parts it has to and copies every other ZIP entry byte for byte.
- **The worker does the file I/O.** Pages only run the pickers and ask for permission, which need a click. The handle goes into IndexedDB under a random id, and only the id crosses the RPC and syncs through the Chrome profile.
- **No queue.** A change is saved at once or fails (PRD §5), on the service's serial chain.
- **Refuse rather than damage.** Anything that could not be kept right when rows move makes the whole file not compatible.

## 3. Backend

`ExcelBackend` implements `TrackerBackend` (initial HLD §6). The config id is the handle's id and the name is the file name.

- Every method reads the whole file, checks that it can be kept, turns the four tabs into the same tables as the other backends, runs the shared table operation and writes the file back whole. So row matching, conflicts, status history and seeds are the same code for every backend.
- A read tidies (initial HLD §6.1): it sorts the rows, rebuilds the colour rules, puts the dropdowns right and adds missing tabs, and writes only when something is out of place. A file that does not read cleanly is not written. The content last found tidy is cached, so an unchanged file is not parsed again.
- **Rows that move.** Sorting and inserting move rows. One walk covers everything that names a row of the main tab: cell formulas, conditional formatting, data validation, links, merges, notes, pictures, tables, defined names and charts. A reference to one row follows its job. A range is kept when it takes in every job or none of them. The same walk runs first without changing anything, and refuses the file when it could not be rewritten: pivot tables, data connections, macros, signatures, form controls, data tables, ranges over part of the jobs and the like.
- Formulas are not calculated. A formula cell shows its cached result, and a saved file is marked to be recalculated on opening.

## 4. Writes and outside changes

- A write reads the file afresh, applies the operation and saves through `createWritable`, which replaces the file whole or not at all. If the file changed between the read and the close, the write starts again on the new content, at most three times. So another program's changes are kept, and a change that conflicts with them is refused.
- `TrackerService` runs Excel writes one at a time and reloads after each. Nothing is pending, retried or cached by age. After a save the file refused, the pages do not read again at once: that read would succeed and hide that the file cannot be saved.
- While an extension page shows an Excel tracker it calls `tracker.check` every second; the worker compares the file's time and size with what it last saw and reloads when they differ. A page that becomes visible calls `tracker.load`.

## 5. Files, handles and access

- `src/platform/file-handles.ts` keeps handles in the IndexedDB database `sh-files`. Switching and disconnecting forget every handle but the tracker's.
- `src/platform/file-pickers.ts` looks the picker functions up at the moment of the click (PRD §14.3).
- A file problem is a `TrackerError` with its own code: `FileAccess` (Chrome withdrew access), `FileProblem` (anything else about the file) or `NoFile` (this computer has no handle). Each gives a stale, read-only snapshot, so the pages hide the controls that write without knowing about files. A file without the `Company` and `Title` columns is `SchemaInvalid` to the backend, as every backend's is, and the service publishes it as `FileProblem`.
- A computer that has never opened the file, on the same Chrome profile, gets `NoFile`. A file with the tracker's name, once read and accepted there, is stored under the tracker's id, so the computers agree on one config; a refused file never takes that id.

## 6. Pages and job sites

- Set-up starts with the storage choice. Google's steps follow only for Google Sheets; finishing a switch from Google Sheets to Excel signs out of Google.
- **Set up again** is a link to the app page with the hash `#set-up`, which opens set-up over the connected tracker.
- Without access the popup shows its form from the last good copy, and **Add to tracker** and **Open board** ask for the file first thing in the click.
- A job-site page shows the last good copy. Without access its Tracker button keeps the normal state and opens the board through the RPC `ui.openBoard`, which content scripts may call, as they may `page.load`, `site.health` and `ui.openOptions`.

## 7. Testing

- The Excel backend runs the backend contract tests (initial HLD §6.3) over an in-memory file handle, and its own tests for fidelity, references, refusals and speed with 2,000 rows.
- `e2e/excel.spec.ts` drives the built extension with real handles from the browser's private file system, which stand in for the system's file dialogs.
