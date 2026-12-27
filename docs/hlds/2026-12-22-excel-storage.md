# Stillhunt: high-level design (Excel file storage)

Date: 2026-12-22. How the tracker lives in an `.xlsx` file on the user's computer, next to Google Sheets. Requirements: [Excel storage PRD](../prds/2026-12-22-excel-storage.md). Extends the [initial HLD](2026-12-16-initial.md) and the [extension points HLD](2026-12-19-extension-points.md); where they differ, this file wins. Rules for changing the code: [Excel storage LLD](../llds/2026-12-22-excel-storage.md).

## 1. Overview

Excel is a second storage backend, type `excel`, behind the `BackendProvider` seam. The user picks a file in an extension page; the page keeps Chrome's reference to it (a `FileSystemFileHandle`) in IndexedDB. The service worker, which shares that database and Chrome's permission, does every read and write. The meaning of each change (status history, conflicts, sort order, seeds) comes from the same pure `backends/ops` that Google Sheets uses; the backend only turns a workbook into tables and a change into the smallest edit of the workbook's own XML.

```mermaid
flowchart LR
  subgraph Page["Extension page (options, popup)"]
    UI["Set-up, board, settings, popup"]
    TF["platform/tracker-file.ts: dialogs, permission, file stamp"]
  end
  IDB[("IndexedDB: file reference")]
  subgraph Worker["Service worker"]
    TS["TrackerService"]
    XB["ExcelBackend"]
    OPS["backends/ops (shared rules)"]
    WB["Workbook: zip, XML, rows, references"]
  end
  FILE[("tracker.xlsx")]
  UI --> TF
  TF -- "stores the reference" --> IDB
  UI -- "RPC" --> TS
  TS --> XB
  XB --> OPS
  XB --> WB
  XB -- "reads the reference" --> IDB
  XB -- "getFile, createWritable" --> FILE
```

## 2. Key decisions

| # | Decision | Rejected alternative and why |
| --- | --- | --- |
| E1 | **The worker reads and writes the file**, not the page. | Writing from pages: job sites and several open pages would each need their own path, and two pages could overwrite each other. One worker chain keeps changes in order. |
| E2 | **The workbook is edited in place.** Only the cells, rows, rules and references that change are rewritten; every other part of the package is copied as the same bytes. | A spreadsheet library that loads and re-saves the file: each drops something (charts, comments, threaded notes, other apps' extensions), which PRD §3 calls a failure. |
| E3 | **What cannot be kept right is refused**, when the file is opened and at every read, before anything is written. The rule depends on the file only, never on today's row order, so a file does not work one day and fail the next. | Trying anyway and failing at the first sort. The user would find out in the middle of using it. |
| E4 | **No new runtime dependency.** Zip uses the browser's own compression streams, XML a small lossless reader. | A zip or XML package: more code to trust with the user's file, and none keeps the untouched parts byte for byte. |
| E5 | **Excel changes are never queued.** They run one at a time on the service's chain and either are in the file or have failed when the answer arrives. | The persisted queue of Google Sheets. It could write a change hours later, over newer edits made in Excel. |
| E6 | **The file is re-read and compared just before it is replaced.** If another program changed it meanwhile, the change is applied again to the new content (3 tries). | Trusting the first read. Applying and packing takes long enough for a sync client to swap the file. |
| E7 | **A failed read or save makes the tracker read-only until a read succeeds** (PRD §7.2). A failed save is not followed by an automatic re-read, which would clear the reason at once. | A toast only. The next change would fail the same way. |
| E8 | **Colour rules for Excel use a shorter formula** with the same meaning and the same marker as in Google Sheets. | The Google formula: it grows with every label and passes Excel's limit of 8,192 characters at about 30 labels; Excel then calls the file damaged. |
| E9 | **The tracker's identity is a random ID made when a file is picked.** It syncs with the file name through the Chrome profile. Another computer that opens a file of the same name keeps the ID, so the first computer is not asked again. The settings of the profile can arrive after set-up has started there: set-up takes the tracker on when the page learns of it. | Using the file name as the identity: two different files often share a name. |
| E10 | **Pages look at the file's time and size every second** and ask for a read when they changed. | `FileSystemObserver`: newer than the minimum Chrome version, and silent for some network and synced folders. |
| E11 | **Our colour rules come after the user's.** Where both match a row, the user's colour shows. | First, as in Google Sheets: the user's own rules would have to be renumbered, and PRD §3 keeps them as they are. |
| E12 | **Jobs that share Company and Title are told apart by their content.** Each gets a key made of everything in its row, so it can be opened, edited and moved on its own (PRD §8.2). A key finds the row it was made for or none, never the other one. Google Sheets refuses the change. | The row number: after a sort or a change made elsewhere it can point at the other row, and nothing would show it. An ID in the file: a column of ours in the user's list, and Excel copies it together with the row. |

## 3. Data flow

**Read.** Check permission → read all bytes → same bytes as last time: reuse the parsed workbook → otherwise unzip, parse, check that everything can be kept (§5) → tidy (add missing tabs, colour rules and dropdowns, sort) → write only if tidying changed something → store the snapshot with the file's stamp.

**Save.** Same read → run the shared op on the tables (it refuses on a conflict) → edit the XML, sort the rows in the same step → pack → look at the file again (E6) → replace it whole → re-read and publish the snapshot.

**Replacing the file.** `createWritable` writes to a temporary file beside the original and swaps it in on `close()`. Until then the original is untouched, so a crash, a full disk or a lock leaves it as it was.

**Set-up.** The page opens the system dialog, stores the reference under a new ID and sends the ID to the worker. `tracker.inspect` reads only. For an existing file the page then asks Chrome for permission to change it, and only after that `tracker.open` writes. `tracker.create` writes a new workbook. The references of files no longer used are deleted when a tracker is connected or disconnected.

## 4. States the user sees

| State | Error code | Board and Settings | Popup | Job sites |
| --- | --- | --- | --- | --- |
| Works | none | Editable | Form | Normal |
| Chrome withdrew access | `FileAccess` | Read-only, **Allow** | Form; asks on **Add to tracker** and **Open board** | Last copy, normal button, click opens the board |
| Any other file problem | `FileMissing`, `FileBusy`, `FileNotWritable`, `FileUnreadable`, `FilePassword`, `FileUnsupported`, or no Company/Title column | Read-only, reason, **Set up again** | Reason and **Set up again** | `Tracker error` with the reason |
| Never opened on this computer | `FileElsewhere` | Set-up at Create or open, names the file | Same line, **Set up tracker** | `Set up tracker` |

The message of a file error is a clause ("it was moved, renamed or deleted") that every surface puts in its own sentence.

## 5. Keeping the rest of the file right

Sorting and adding a job move rows. Everything that points at a job row moves with it: formulas in any tab, named ranges, charts, comments and threaded comments, links, single-row merges, conditional formatting, dropdowns, tables and the formulas they fill new rows with, filters, sparklines, pivot sources, pictures of cells, form controls of other tabs. The rules:

- A reference to **one job row** follows that job.
- A range over **the whole job list** (it starts at or above the first job and ends at or below the last one, or is a whole column) stays, and grows when a job is added below its end.
- A range over **several but not all job rows** cannot stay right once rows are sorted, so the file is refused (E3). That includes a range of several rows that starts below the first job, also when the list does not reach it yet: the next jobs would.
- A **running total** in the job tab (`COUNTA(A$2:A7)` in row 7, for a number or a sum that runs down the list) keeps its start and still ends at the row of its formula, or as far above it as before, as if the formula were copied there. One that starts at the first job and ends above its own row is refused: in the first row it would end before its start. In another tab such a range is refused: its end follows that tab's rows, not the jobs.
- A range a formula works out itself (`OFFSET`, `$A$2:INDEX(…)`) may start at the header or the first job, which stands for the top of the list and stays. One that starts at another job is refused: how far it reaches is not known, whether the list reaches that row yet or not.
- A **colour rule or dropdown in the job tab** moves with its rows. On one row it goes on looking at the same cells, in this tab or another. On some of the rows, the parts of its formula without `$` may mean the row itself, a row above it, or a range from the top of the list to it. One that looks at other cells for each row, such as `Lists!A1:A3` for a dropdown on two jobs, is refused: with `$` it is fine.
- The names Excel and Google Sheets make themselves for filters, print areas and saved views only say how a tab looks. They follow where they can and never refuse the file.
- Also refused, because rows cannot be moved through them safely: cells merged across job rows, array formulas and data tables across job rows, a pivot table, form controls or an XML map in the job tab, a table that covers part of the list or has a totals row, macros, a digital signature, change tracking.

Formula results are not calculated: a formula cell shows its last saved result, and the workbook is marked to recalculate when opened. A Status or other cell that holds a formula is never overwritten.

## 6. What can go wrong

"Change" below means every action that writes: add, move, edit, undo, status mode, new label, each setting, and the tidying of a read. They share one path, so they share the answers.

| Case | What the user sees and what happens to the data |
| --- | --- |
| **Saved, but the answer is lost, and it is retried** | The page shows the change as failed, then the re-read shows it saved. A retried add is refused as "Already in tracker". A retried move, edit or undo is refused as a conflict and shows the current value, so no status label is added twice. A retried setting or label is written again with the same result. |
| **The file is missing, locked, not writable, full disk, or Chrome refuses access** | The change fails with the reason, the card goes back, typed text stays: in the forms, and in the card panel for as long as it is open, where it is saved again by itself once the tracker can be changed. The file is as it was (§3). The tracker is read-only until a read succeeds or access is allowed. |
| **Two changes overlap** | They run one after another in the order made. The second is checked against the file the first one left. If the first was refused, the second is still checked on its own: it is saved if the job is as expected, else refused. Undo follows the same rule; an Undo after a refused move is not offered. In the card panel an edit made while Company or Title is being saved waits for that save, then goes to the job under the name it has. The key of a job that shares its name (E12) changes with every change; the worker remembers what its own changes made of it, so a second change finds the job. After a restart of the worker in between, it is refused as below. |
| **The page closes or Chrome stops midway** | Either the old or the new file is there, never a mix. A change that had not reached the swap is lost, and the user was not told it was saved. Nothing is written after a restart. |
| **The file was changed elsewhere meanwhile** | Changed before the save: applied on top, or refused as a conflict if the same cell or status changed. Changed during the save: noticed just before the swap and applied again; after 3 tries it fails with "another program is using it". A job that shares its name (E12) and was changed at all is not guessed at: the change is refused with "This job was changed in the file. Try again.", typed text stays, and the board shows the new state. |

**Create** and **open** differ in three points. If create fails after the dialog, an empty file with the chosen name may remain, and **Try again** fills it. If open fails, nothing was written and the current tracker stays connected. If the answer to either is lost, the tracker is connected and a reload of the page shows it.

**Disconnect** does not touch the file. Repeating it is harmless.

Known limitations:

- **Can lose data:** a change another program saves in the few milliseconds between the last look and the swap is overwritten. The user is told not to use Excel at the same time (PRD §3).
- A range that ends exactly with the last job (`$A$2:$A$6` with five jobs) is taken for the whole list. It grows with jobs added in Stillhunt. When jobs are typed below it in Excel, it covers only some of them and the file is refused, with the reason.
- **Can lose typed text:** closing the card panel while the tracker cannot be changed drops a text whose save failed. The panel shows the text and the reason until then.
- **Can lose data:** choosing an existing file in the save dialog empties it before Stillhunt sees it. The form says so (PRD §4.3).
- **Can lose data:** Excel with the file already open does not see Stillhunt's changes, and saving there replaces them.
- Two copies made by cloud storage are not detected (PRD §11).
- **Can lose typed text:** when both of two jobs that share their name are changed elsewhere while one is open, the card panel says that the job is no longer there, and a text not saved yet is gone. The job can be opened again from the board.
- The dropdowns list the first 999 labels or categories.

## 7. Service and contract changes

- `BACKEND_TYPES` gains `excel`. `BackendProvider` gains `direct` (never queue), `promote` (keep an ID, E9) and `keepOnly` (forget old references). `sh:backend` keeps its stored shape.
- `tracker.inspect` takes the storage type; `tracker.create` takes the picked file's ID; `tracker.open` takes the ID to keep.
- The snapshot carries `stamp`, the file's time and size, which pages compare (E10). A snapshot with an error from an Excel tracker is `readOnly`.
- The content script still sees only the page snapshot. File names and paths never reach a job site; the reason clause does.
- No new permission and no new host in the manifest. With an Excel tracker no Google call is made: set-up checks the Google sign-in only after Google Sheets is chosen, and finishing a switch to Excel signs out of Google.

## 8. Testing

- **Unit:** zip, XML, references, row moves, styles, number formats, each on small inputs.
- **Integration:** the backend contract suite runs against `ExcelBackend` with an in-memory file; workbooks with charts, comments, tables and links are saved and compared part by part.
- **End to end:** set-up, popup, board, lost access and restart in the built extension, with the dialogs replaced by ones that return a file in the browser's private storage. The dialogs and Chrome's own permission question cannot be automated; PRD §13 lists what is checked by hand.
