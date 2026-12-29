# Stillhunt: high-level design (Excel file storage)

Date: 2026-12-22. How the [Excel storage PRD](../prds/2026-12-22-excel-storage.md) is built. Extends the [initial HLD](2026-12-16-initial.md), the [board HLD](2026-12-18-board.md) and the [job sites HLD](2026-12-19-job-sites.md); where they differ, this file wins. "PRD §n" is a section of the Excel storage PRD. Details are in the [low-level design](../llds/2026-12-22-excel-storage.md). Code comments cite this file as `excel HLD §n`.

## 1. Overview

An Excel tracker is a second storage backend next to Google Sheets. The worker owns every read and write of the file; extension pages only pick the file and ask Chrome for access, because both need a click.

```mermaid
flowchart LR
  P["Extension pages: set-up, board, Settings, popup"] -- "pickers, requestPermission (click)" --> C["Chrome"]
  P -- "keeps the file handle" --> I[("IndexedDB")]
  P -- "RPC: load, write, create, open" --> S["Worker: TrackerService"]
  P -- "looks at the file's date and size every second" --> F[("tracker .xlsx")]
  S --> B["Excel backend"]
  B -- "takes the handle" --> I
  B -- "reads and replaces the whole file" --> F
  S -- "snapshot: last good copy" --> P
  S -- "page copy" --> J["Job sites"]
```

| Component | Job |
| --- | --- |
| **File access** (`src/platform`) | Pickers, permission questions and the handle store. |
| **Workbook** (`src/backends/excel/ooxml`) | Opens an `.xlsx`, changes only what is asked and writes the rest back as it was. Knows nothing about trackers. |
| **Excel backend** (`src/backends/excel`) | The tracker on top of a workbook: load and tidy, the eight writes, create, preview. Uses the same rules (`backends/ops`, `src/tracker`) as Google Sheets. |
| **TrackerService** | Runs loads and writes one at a time, as for Google Sheets. For an Excel tracker it never persists a write. |
| **File watch** (extension pages) | Sees a change made by another program and asks the worker to read again. |

## 2. Data flow

- **Read.** The backend asks Chrome whether it has access, reads the file, checks that everything in it can be kept, and tidies: missing tabs, colour rules, dropdowns, row order. It writes only when one of these was out of place. The rows become the snapshot every page shows.
- **Write.** Each write is a full cycle: read the file, apply the change to what is there (Conflict, Duplicate and "row is gone" are decided here), re-sort, build the new file in memory, check that the file on disk is still the one that was read, replace it, read it back.
- **Create.** The page opens the save dialog and stores the handle. The worker writes a finished tracker into it, then stores the connection.
- **Open.** The page opens the file dialog and stores the handle. The worker previews the file, which also refuses what cannot be kept. The page asks for permission to change the file. The worker then opens it like any read.
- **Connection.** `storage.sync` holds the type, a random id and the file name. The handle is in this browser's IndexedDB under that id. A browser with the connection but no handle is "another computer" (PRD §7.3). When a file with the connected name is opened there, it is taken for the same tracker and keeps the id, so both computers stay connected. Any other file, and any new one, is another tracker with its own id.

## 3. Decisions

| # | Decision | Rejected | Why |
| --- | --- | --- | --- |
| X1 | The worker is the only reader and writer. Pages pick and ask for access. | Pages write the file. | One owner keeps changes in order across the popup, several tabs and job sites. The access Chrome gives a page covers the worker too (PRD §12). |
| X2 | Our own small `.xlsx` layer that edits the parts it must and copies every other part byte for byte. No new runtime dependency. | A spreadsheet library. | Libraries rebuild the file from what they understand, so comments, charts or rules they do not know are lost. That breaks "everything that is not Stillhunt's is kept". |
| X3 | **A file with content Stillhunt cannot keep right is refused as a whole, whenever it is read**, not only when a change would touch it. This covers references to some of the jobs but not all (for example `SUM(H2:H5)` in a tracker of nine jobs), merged cells across job rows, array formulas over several cells, data tables and a pivot table on the tracker tab, form controls linked to a job row, formulas across several tabs, workbooks that count dates from 1904, and signed files. | Refuse at the first sort that would break it. | The user learns it when choosing the file, not in the middle of a move. A reference to one job, to all jobs, or to whole columns is kept right. |
| X4 | Excel writes are never stored. They wait in the worker's memory only while an earlier one is being saved. | The persisted queue with a flag. | PRD §5: a change is saved at once or it fails. A stored entry could be written hours later to a file that has moved on. |
| X5 | A write replaces the file through Chrome's swap file, after a second look at the file on disk. If it changed since the read, the write starts again from the new content, up to three times. | Trust the first read. | Closes most of the gap in which another program's change could be overwritten (§4). |
| X6 | After a write the file is read back and compared with what was meant to be written. | Trust the result of closing the file. | Tells "saved but the answer was an error" from "not saved", so the user is told the truth. |
| X7 | One state for every file problem (`FileProblem`, with a reason) and two routine ones: `FileAccess` (Chrome withdrew access) and `FileElsewhere` (no handle in this browser). They travel in the snapshot's `error`, with `readOnly` set. | A new state machine. | Every page already reads the snapshot, and the write controls already hide on `readOnly`. |
| X8 | External changes are found by looking at the file's date and size once a second from an open extension page. | `FileSystemObserver`. | The observer is not among the calls PRD §14.3 allows, and it does not report every change in synced folders. |

## 4. What can go wrong

Every action that changes the file runs the same write cycle (§2), so these answers hold for: add a job, move a card, edit a field, Undo, the status mode, labels and settings, turning a site on or off, and the tidying on a read. Undo is an ordinary write that is refused unless the status is still what the move wrote. Create, open, switch and disconnect are listed where they differ.

| Case | What the user sees and what happens to the data |
| --- | --- |
| **A write succeeds but its answer is lost, and is retried** | The file reports an error on closing although it was replaced: the read-back (X6) finds the intended content and the change counts as saved. The worker stops after the write and before the page hears of it: the page says that something went wrong and reads the file again, so it shows what the file holds. Trying again is safe: an add is refused as a duplicate; a move, an edit or an Undo meets the new value and is refused as a conflict, never applied twice; settings and labels written twice give the same file. **Create** retried finds the tracker its first try made and connects it as it is, with the jobs added since; it writes only into an empty file, which is what the save dialog leaves. **Open** retried finds nothing left to add. |
| **The file is unreachable, slow or refuses the write** | There is no network and nothing waits. The change fails with the reason, the card goes back, the popup and the panel keep what was typed, and Stillhunt becomes read-only until a read succeeds (PRD §7.2). The file is as it was: Chrome replaces it only when the new content is complete. A slow disk shows "Saving…" until it answers. There is no time limit, because giving up on a write that then succeeds would be a false report. If access was withdrawn, the same happens with **Allow** (PRD §7.1). If **create** cannot write, or the user decides to keep changes that still wait for Google, the new file stays empty, nothing is connected and the previous tracker stays. |
| **Two changes overlap** | They run one after another, in the order they were made, from all tabs and the popup; each reads what the one before it wrote. If the first one is refused or fails, the second still runs against the file as it is: it is saved if it does not depend on the first, and refused as a conflict if it does (for example an Undo of a move that failed). A change made while the answer to the previous one is outstanding waits for it. **Switch** and **Disconnect** wait for running changes; a change that starts after them is refused, never written to the other tracker. |
| **The user closes the page, or the process stops, midway** | Closing the page does not stop the worker's write; the change is saved. If Chrome or the computer stops during a write, the file holds the old or the new content, never a part. Changes still waiting behind it are lost; they were shown as "Saving…", never as saved. Chrome may leave a `.crswap` file next to the tracker, which is safe to delete. A stop during **open** leaves the previous tracker connected; the file may already have the added columns and tabs. A stop during **create** can leave an empty file that is not connected. |
| **The data was changed elsewhere meanwhile** | Changes made before the write started are read and kept, and a change to the same cell is refused as a conflict that shows the current value. A change that lands between the read and the replacement makes the write start again (X5). When a file keeps changing, the change fails after three tries with "another program is using it". A file moved, renamed or deleted gives the file problem state. **Switch** or **Disconnect** on another computer reaches this one through the Chrome profile; the next call uses the new connection. |

**Known limitations**

- **Can lose data:** a program that saves the file in the few milliseconds between Stillhunt's last look and the replacement is overwritten. Chrome offers no lock against other programs.
- **Can lose data:** Excel keeps its own copy of an open file. Saving in Excel overwrites what Stillhunt wrote since Excel opened it. The user is warned in set-up and Settings.
- **Can lose data:** two computers that change the file before the cloud storage has synced end up with two copies. Stillhunt sees one of them.
- Two computers of one Chrome profile can work on different files of the same name, because Stillhunt sees only the name of a file, not its folder. Each file stays whole.
- **Can lose data:** choosing an existing file in the save dialog empties it before Stillhunt sees it. The form says so (PRD §4.3).
- Charts on the tracker tab or elsewhere keep pointing at the right jobs, but show the picture saved by Excel until Excel or Google Sheets opens the file. The same is true of formula results.
- A total row below the jobs is told from a job by having nothing in Title, Status and Updated on. With something there it counts as a job, and a sum over the jobs above it makes the file refused (X3). For the same reason a last row with only a Company opens fine, but a status or title for it is refused, with the file unchanged, while a formula covers only the jobs above it.
- A file is refused when a formula, chart or named range covers only some of the jobs (X3). Adding a job row by hand below a range that covered all of them causes this.
- Pictures, shapes and charts placed next to a job, and manual page breaks, stay where they are when rows are sorted, as with a sort in Excel.
- References written as text (`INDIRECT("Tracker!B5")`) are not adjusted when rows move, as in Google Sheets.

## 5. Access

- The worker asks `queryPermission` before each read and never triggers a question. Without access it keeps the last good copy and reports `FileAccess`.
- A page asks with `requestPermission` inside a click: **Allow**, **Add to tracker**, **Open board**. When it is granted, the worker reads again and every open page follows through the snapshot.
- Job sites get the last good copy and a flag that says access is missing; the Tracker button then opens the board. They never cause a question.

## 6. Privacy

With an Excel tracker no code path reaches Google: set-up checks for a Google session only after **Google Sheets** is chosen, and the Google client is built only for a Google Sheets connection. Finishing a switch from Google Sheets to Excel signs out, which is the one request that goes to Google. The file's content stays in the file, the snapshot and the worker's memory. Its name and type sync through the Chrome profile.
