# My details in an Excel tracker, and one queue for both storages

Date: 2026-12-30. How [My details](../prds/2026-12-25-my-details.md) works when the tracker is an [Excel file](../prds/2026-12-22-excel-storage.md). Extends the [my-details HLD](2026-12-25-my-details.md) and the [excel HLD](2026-12-22-excel-storage.md); where they differ, this file wins. It also replaces decision E7 of the excel HLD: changes to an Excel tracker go through the same queue as changes to a Google Sheet (D2). "Details HLD §n" and "Excel HLD §n" cite those two. Code for this feature cites `details-excel HLD §n`.

## 1. What the user gets

The same feature as with Google Sheets: the band in the popup, the section in Settings, and a `My details` tab that can be edited by hand. The differences:

| | Google Sheets | Excel file |
| --- | --- | --- |
| **Remove** | Deletes the row | Empties the name and value; the row stays as a blank line (§3, D1) |
| Texts | "your sheet" | "your file" |
| Second paragraph in Settings | "Kept in the My details tab of your sheet, so anyone you share the sheet with can read them." | "Kept in the My details tab of your file, so anyone who can open the file can read them." |
| While Chrome withholds access, or the file has a problem | – | The popup still copies from the last good copy, without **Edit**; Settings shows the list as text |

A new Excel tracker is made with the tab and the six predefined names. A file without the tab, or with a blank one, gets it with the first change in Settings, never on a read. A tracker downloaded from Google Sheets brings its details along.

## 2. Data flow

Only the parts in **bold** are new. The rules for reading the tab and for each change are the shared ones in `src/tracker/details.ts` and `src/backends/ops/details-ops.ts`.

```mermaid
flowchart LR
  SET["Settings, board, popup"] -- "any change" --> TS["TrackerService"]
  TS --> Q["<b>One queue</b>"]
  Q -- "Google Sheets" --> GS["Sheets backend"]
  Q -- "<b>Excel</b>" --> XL["Excel backend<br/><b>changeDetail</b>"]
  OPS["details-ops: one change, one edit"] --> GS
  OPS --> XL
  XL -- "<b>edit as cells</b>" --> BOOK["Book"] -- "whole file, checked" --> FILE[("The .xlsx file")]
  TS -- "removed row, for Undo" --> REM[("storage.local")]
  TS -- "snapshot with details" --> POP["Popup band, Settings"]
```

- **Reading.** The tab is read with the other side tabs, on every read of the file. A number or date typed by hand is shown as the file formats it.
- **Writing.** A change is an ordinary Excel save (Excel HLD §4.2): read the file, apply the change, check that nobody changed the file meanwhile, replace it whole. Text is written as a text cell, so `+48`, `007` and `=1+1` stay as typed. In a tab that Stillhunt makes, both columns also have the text format, so a value typed there by hand keeps its `+` or `0`.
- **Tidying** leaves this tab alone.

## 3. Decisions

**D1. Remove empties the name and value and leaves the row.** This departs from the PRD, which says that the row is removed (§9, M8).

| Option | Trade-off |
| --- | --- |
| **Empty the two cells (recommended)** | Nothing else in the file moves, so formulas, comments, the user's own columns and tables around the list cannot break. Undo puts the two cells back in the same row. The list in Stillhunt is the same, because a row without a name is ignored. The tab keeps a blank line, which the user can delete in Excel. |
| Delete the row | No blank line. An Excel file has no "delete row": Stillhunt has to rewrite every formula, comment, link, chart and name that points below it, and has to refuse files where that has no right answer. That machinery exists for the jobs, but it only moves rows; taking one out, and bringing it back whole after Excel has saved the file in between, is new. |

**D2. Every change goes through the one queue, and the backend only decides where it is written.** This holds for all changes, to jobs, labels and settings too, and replaces "never queued" (excel PRD §3 and §5, Excel HLD E7).

| Option | Trade-off |
| --- | --- |
| **One queue for both (recommended)** | One path to build, test and review: order, Undo, changes that build on a refused one and a worker that stops are already solved there. A change made while the file is locked or Chrome withholds access is kept and saved later. A change can wait in this browser, so the file is not always complete. |
| Excel writes directly, as built now | The file holds everything the user was told is saved. Order, Undo and refused changes need a second version for details, and a change that cannot be saved at once is lost or typed again. |

What this means:

- **Normally nothing looks different.** The change is stored, written to the file right away, and the page is told "saved" only after that.
- **What waits:** a change that meets a problem of the file or of access (locked, moved, not writable, not readable, access withdrawn). It is not counted as a try, and ends after 7 days as with Google Sheets. What is wrong with the change itself, such as a conflict or a name already in the list, is refused at once.
- **When it is saved:** when the once-a-second check of an open page finds the file or the access back, on **Allow**, Refresh, and when a Stillhunt page opens.
- **What the user sees:** the texts that exist for Google Sheets, "Not saved yet (…)" and "2 changes waiting to be saved." The board and Settings still turn read-only while the file has a problem, so only changes already on their way wait, and jobs added in the popup without access.
- **Popup without access:** when the user refuses Chrome's question, the job waits. Today the add fails and the text stays in the form.
- **Another file:** a waiting change belongs to its tracker and never reaches another file. Switch and Disconnect ask first, as with Google Sheets. **Set up again** with the same file keeps the waiting changes.
- **Removed:** `direct-write.ts` and the `queued: false` switch.

**D3. A file whose `My details` tab is something else is refused when it is picked:** the job list itself has that name, or the name belongs to a chart sheet. The same rule already holds for `Statuses`, `Categories` and `Settings`. The alternative, refusing only the first change, tells the user weeks later.

## 4. What can go wrong

The detail changes are: a new text, a new detail, Remove, and Undo of a Remove. They share one path with each other and with the changes to jobs, labels and settings, so they share the answers unless one is named.

| Case | What the user sees | What happens to the data |
| --- | --- | --- |
| The save succeeds, its answer is lost, it is retried | As with Google Sheets: "Something went wrong. Try again.", then the list as it is in the file | A detail change is written once: the retry sees that it is made already. A retried change to a job can be reported as a conflict or a duplicate although it was saved; nothing is written twice. |
| The file is locked, moved, or Chrome withheld access | "Not saved yet" with the reason and, for access, **Allow**. The section turns to plain text and shows the list with the waiting changes. | The file is unchanged. The change waits in this browser, in order, also across a restart. |
| The change itself is refused | The reason; typed text stays; a removed detail comes back | Nothing is written. Changes that build on a refused rename are made under the name the row kept, and those that build on a refused new detail end with it. |
| Two changes overlap, or one starts before the other ended | Both outcomes, a refusal beside a later success | One after another in the order made |
| The page closes midway | Nothing more | The change is stored in the browser before the file is touched. If Chrome withdraws access with the last tab, it is saved the next time Stillhunt has access. |
| The worker stops midway | As for a lost answer | The file is replaced whole or not at all, and the next worker goes on with the queue |
| Another program changed the file, also while a change waited | The file's list. "“GitHub” is no longer in your file." when the row is gone. | The change is checked against the new content and goes to the row that has the name now. Undo writes into the emptied row; when that row was filled or deleted meanwhile, the detail goes to the end of the list. When the name is back with another value, Undo is refused. |

**Known limitations**

- **Can lose data.** A waiting change exists only in this browser. It is lost when the extension is removed, when the user discards it on a switch, or after 7 days. The user sees that it waits, and is told when it was dropped.
- **Can lose data.** Text typed in the last field when the browser itself is killed, and a new detail that waited and is refused because its name was added by hand meanwhile (Details HLD §15).
- **Can overwrite data.** A value that waited replaces one typed into the file by hand meanwhile, as with Google Sheets.
- When two jobs have the same company and title and Stillhunt restarted or another program changed the file while a change to one of them waited, that change can be refused, because Stillhunt cannot tell which of the two was meant.
- **Can lose data.** Editing the file in Excel at the same moment can lose one side's change (Excel HLD §13). The user is warned in set-up and in Settings.
- **Can overwrite data.** Two people who change the same value in a synced file: the later one wins.
- A formula in a value is replaced by text when the value is edited in Settings, as with Google Sheets. Remove and Undo bring the formula back.
- Every Remove leaves a blank line in the tab (D1).

## 5. Testing

- The shared contract group for details runs on the Excel backend too. Its two cases that expect a deleted row get the Excel answer beside the Google one.
- Unit tests for each edit in a file made by hand: moved and own columns, a formula, a date, a blank line, a chart sheet of that name. Every untouched part of the file stays byte-equal.
- Service: the queue tests run for an Excel tracker too: a locked file, withdrawn access, then both back, a restart of the worker in between, a switch, and stops after every step. The tests of the direct write go.
- Browser tests: a job added and a detail changed while access is withdrawn, saved after **Allow**. And a new Excel tracker, a value saved, copied from the popup, removed and put back.

## 6. Documents that change with the build

The excel PRD: "never queued" in §3, "Save" in §5, the popup without access in §7.1, and the texts about a failed change. The my-details PRD: Remove in an Excel file (§9, M8). The excel HLD: E7, E12, the picture in §4.2, and the storage table in §9. Both low-level designs.
