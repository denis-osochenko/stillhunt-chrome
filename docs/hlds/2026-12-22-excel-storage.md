# Stillhunt: high-level design (Excel file storage)

Date: 2026-12-22. The second storage backend: an `.xlsx` file on the user's computer. Extends the [initial HLD](2026-12-16-initial.md), the [add-page HLD](2026-12-17-add-page.md), the [board HLD](2026-12-18-board.md), the [job sites HLD](2026-12-19-job-sites.md) and the [extension points HLD](2026-12-19-extension-points.md); where they differ, this file wins. Requirements: [PRD](../prds/2026-12-22-excel-storage.md). Details for changing the code: [LLD](../llds/2026-12-22-excel-storage.md).

## 1. Overview

The user picks a file with Chrome's file dialogs. The page keeps the returned `FileSystemFileHandle` in IndexedDB, which the extension's pages and its service worker share. The worker does all reading and writing through that handle, on the same serial chain as Google Sheets; pages do only what needs a page: the dialogs, asking for access on a click, and noticing that the file changed.

```mermaid
flowchart LR
  subgraph Pages["Extension pages"]
    UI["Set-up, board, settings, popup"]
    Files["platform/local-file.ts"]
  end
  subgraph Worker["Service worker"]
    Service["TrackerService"]
    Backend["backends/excel"]
    Xlsx["backends/xlsx"]
  end
  IDB[("IndexedDB<br/>file handles by id")]
  Sync[("storage.sync<br/>sh:backend")]
  File["Job tracker.xlsx"]
  UI -- "rpc" --> Service
  UI --> Files
  Files -- "dialogs, requestPermission, stamp" --> File
  Files --> IDB
  Service --> Backend
  Backend --> Xlsx
  Backend --> IDB
  Backend -- "getFile, createWritable" --> File
  Service --> Sync
```

## 2. Key decisions

| # | Decision | Why |
| --- | --- | --- |
| E1 | The worker reads and writes; pages never do. | One owner and one serial chain, so quick changes from several pages are saved in order. A handle stored in IndexedDB works in the worker while Chrome grants access. |
| E2 | Own `.xlsx` code (`backends/xlsx`) that edits the package in place: a part nobody changed is copied byte for byte, a changed part keeps every element it does not know. | Spreadsheet libraries rebuild the file from their own model and drop what they do not model (charts, comments, extensions). |
| E3 | Tracker rules stay in `src/tracker` and `backends/ops`. The Excel backend turns the file into a `TrackerDocument`, runs the shared op, and applies the resulting cell edits and row order. | Both backends behave the same and pass the same contract suite. |
| E4 | A change to an Excel tracker never enters the write queue. | PRD §3: it is saved at once or it fails. |
| E5 | A save reads the file, applies the change, writes the whole new file to Chrome's swap file, checks that the original did not change meanwhile, and only then closes the writer, which replaces the original in one step. If it did change, the swap file is dropped and the change runs again on the new content. | No lost edit and no half-written file. |
| E6 | Compatibility is decided on every read, not at the moment of a save. | A file is either usable or not; the user is not surprised by a card move that fails because of a chart. |
| E7 | All file problems share one error code and one state; withdrawn access has its own; a file not opened on this computer has a third. | PRD §7. |
| E8 | A tracker in one of these states is published with `readOnly: true`. | Every control that writes already hides on a read-only tracker. |

## 3. Approaches considered

The PRD (§12) settles that the file is the tracker. Open here was where the file work runs and how the file is edited.

- **File work in an extension page or an offscreen document.** Rejected: a page may not be open when a job site or the popup needs the tracker, two pages would need a lock, and the worker can do it.
- **A spreadsheet library.** Rejected for E2; it is also far larger than the code needed here.
- **Our own package editor in the worker (chosen).** More code to own, but it is the only way to keep what is not ours.

## 4. Configuration and handles

- `BackendType` is `"google-sheets" | "excel"`. `sh:backend` for an Excel tracker is `{ type: "excel", fileId, fileName }`; `fileId` is a random id made when the file is picked, `fileName` the handle's name. The queue key is `excel:<fileId>`.
- IndexedDB database `sh-files`, store `handles`, key `fileId`, value the handle. After a create, an open or a disconnect the worker deletes every handle that is not the current tracker's.
- `sh:backend` syncs through the Chrome profile; handles do not. A config with no handle on this computer is the state `FileNotHere`: set-up opens at Create or open and the popup says the same. Opening a file with the tracker's name there keeps the `fileId`, so the other computers stay connected; any other file is a switch. The picked handle takes over that id only once access is granted and the file is about to be opened, so a refused file never stands for the tracker. On a computer that has the file, every pick is a switch and gets a new id: a file of the same name can be a copy, and the other computers must not go on with the old one unnoticed.

- The worker listens to `sh:backend`. When Chrome syncs another tracker into the profile, it loads that one and publishes its snapshot, so an open board, and set-up that is still at its first step, go on from there.

## 5. Reading

`load()` runs on every page open, on becoming visible, on Refresh, after a save, when a job-site page asks, and when the file changed. An Excel tracker ignores the 30 s cache. Steps:

1. No handle: `FileNotHere`. `queryPermission({ mode: "readwrite" })` not `granted`: `AccessNeeded`.
2. Read the bytes. The parsed workbook of the last read or save is reused only when the bytes are equal.
3. Open the package and check it (§7).
4. Build the `TrackerDocument`: the main tab and the three side tabs, picked by title as for Google Sheets; dates as serials (a 1904 workbook is shifted); category colours from the fills of `Categories` column B, theme and indexed colours resolved.
5. Tidy, in memory: seed missing or blank side tabs, bring our colour rules and our dropdowns' ranges up to date, sort the rows. If nothing changed, nothing is written; otherwise the file is saved once, as in §6.
6. Return the rows, with formula cells marked and user numbers and dates shown through their number format.

**Noticing changes.** While an extension page is open it asks the handle for the file's stamp (modification time and size, or the kind of failure) once a second and calls `tracker.refresh` when it differs from the stamp of the shown snapshot (`fileStamp`).

## 6. Saving

```mermaid
sequenceDiagram
  participant P as Page
  participant S as TrackerService
  participant B as Excel backend
  participant F as File
  P->>S: tracker.setStatus
  S->>B: setStatus (serial chain)
  B->>F: getFile, read bytes
  B->>B: check, run the op, build the new file
  B->>F: createWritable, write
  B->>F: getFile, same stamp as read?
  alt unchanged
    B->>F: close (replaces the file)
  else changed meanwhile
    B->>F: abort, start again (3 tries)
  end
  S->>B: load
  S-->>P: outcome, snapshot
```

- A refused change (`Conflict`, `Duplicate`, `RowNotFound`, …) writes nothing; the snapshot is read again and the outcome is `failed`.
- A file error while saving leaves the file as it was. The snapshot is published with the error and the page does not read again by itself, so the reason stays on screen until the user refreshes, returns to the page or the file changes.
- `Status`, `Added on` and `Updated on` cells that hold a user's formula are never overwritten: a formula in `Status` refuses the change with `FormulaCell`, one in a date cell is left alone.

## 7. What is kept and what is refused

Edits touch only the cells, rows, rules and tabs that belong to the tracker. When rows move, everything in the file that points at them moves too:

| Reference | Rule |
| --- | --- |
| One row of the job rows (cell, `B5:F5`, `5:5`) in formulas, named ranges, charts, links, comments, merged cells | Follows its row. |
| All job rows (or more) | Stays; grows by one when a job is added and the range ended at the last job. |
| A range that a formula works out from one cell (`B2:INDEX(…)`, `OFFSET(B2,…)`) | Stays when that cell is in the first job row ("from the first job on") and follows when it is the formula's own row; from any other job row the file is not compatible. |
| Several job rows but not all, in a formula, named range, chart or pivot table | Cannot follow a sort: the file is not compatible. |
| Areas of conditional formats, dropdowns, protected ranges and ignored errors | Split into the areas their rows moved to. |
| Rows under the last job (for example a total) | Stay under the jobs. |
| The user's table or filter from the header down | Reaches the last job, or the row below the jobs that it ends on, wherever that row goes. |
| Sparklines and the newer forms of conditional formats and dropdowns (`extLst`) | As their plain forms: a sparkline follows its row, areas are split. |
| Pictures and shapes on the sheet | Stay where they are, as when Excel or Google Sheets sorts. |

Also not compatible: a digital signature, tracked changes from a shared workbook, macros, array formulas, merged cells or data tables that cover job rows (elsewhere, for example `FILTER` on another tab, they are kept and their references follow the rules above), a table that starts below the header or has a total row, a rule on another tab that reads the jobs row by row, a rule that would read above the sheet once it starts at the first job, a form control linked to a job's cell, a pivot table on the main tab, formulas that span several sheets by position. A tab with more than 1,000,000 XML elements counts as "too many cells". The message names the item. A package that is an OLE container with an encryption stream is password-protected; anything else that is not a readable `.xlsx` package, including a workbook saved as Strict Open XML and one that unpacks to more than 256 MB, is not a readable Excel file.

Every save drops the calculation chain when formulas moved (Excel rebuilds it) and sets `fullCalcOnLoad`, because Stillhunt does not calculate.

## 8. New file

One workbook with `Tracker`, `Statuses`, `Categories` and `Settings`: seed labels, categories and settings, bold grey header with a bottom border, frozen first row, filter on the main tab, date format `yyyy-mm-dd`, column widths, wrapped text in `Status` and `Notes`, colour rules, the Category dropdown and, in single mode, the Status dropdown. Dropdown sources cover exactly the filled cells and are updated on reads, because Excel lists every blank cell of a longer range. The colour rules are the same formulas as in Google Sheets, with the same marker and formatting version, so a tracker moved between the two keeps them. A rule whose list of statuses is longer than Excel allows is written as several rules.

## 9. States and errors

| Code | Meaning | Extension pages | Popup | Job sites |
| --- | --- | --- | --- | --- |
| `AccessNeeded` | Chrome withdrew access | Last good copy, read-only, **Allow** | Form; **Add to tracker** and **Open board** ask in the click | Last good copy, normal button, a click opens the board |
| `FileProblem` | Any other read or write error, or a file without the `Company` and `Title` columns; the message holds the reason | Last good copy, read-only, **Set up again** | Message and **Set up again**, no form | Last good copy, `Tracker error` |
| `FileNotHere` | The profile's tracker is a file this computer never opened | Set-up at Create or open | The line and **Set up tracker** | `Set up tracker` |

A popup whose own add just failed keeps the form and what was typed.

## 10. Set-up

The first step is the storage choice; nothing of Google runs before the Google Sheets card is clicked. `showSaveFilePicker` and `showOpenFilePicker` are looked up at the click; without them the Excel card is disabled. For an existing file: pick, inspect in the worker (reads only), then ask Chrome for permission to change it, on the pick for a tracker and on **Use this file** for any other file. When Chrome does not ask because the pick is too long ago, the refused step's **Try again** is the click it needs. Finishing a switch from Google Sheets signs out of Google.

## 11. Privacy

With an Excel tracker no code path reaches Google: the token functions belong to the Google Sheets provider, and the factory builds only the configured provider. The browser keeps the snapshot and the handle; the file's name and the storage type sync through the profile.

## 12. Testing

- `backends/xlsx`: unit tests per module, and files written by another program (`test/fixtures/excel/`) that are opened, changed and checked part by part.
- `backends/excel`: the backend contract suite over an in-memory file handle (`test/fakes/excel/`), plus file races, failures and byte equality.
- E2E against the built extension with an OPFS handle in place of the dialogs: create, open, add, move, external change, withdrawn access, problem and recovery, restart, no request to Google.
- By hand before a release: PRD §13.
