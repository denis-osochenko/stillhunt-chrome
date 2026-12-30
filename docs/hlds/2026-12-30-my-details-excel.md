# My details in an Excel tracker

Date: 2026-12-30. How [My details](../prds/2026-12-25-my-details.md) works when the tracker is an [Excel file](../prds/2026-12-22-excel-storage.md). Extends the [my-details HLD](2026-12-25-my-details.md) and the [excel HLD](2026-12-22-excel-storage.md); where they differ, this file wins. "Details HLD §n" and "Excel HLD §n" cite those two. Code for this feature cites `details-excel HLD §n`.

## 1. What the user gets

The same feature as with Google Sheets: the band in the popup, the section in Settings, and a `My details` tab that can be edited by hand. The differences:

| | Google Sheets | Excel file |
| --- | --- | --- |
| **Remove** | Deletes the row | Empties the name and value; the row stays as a blank line (§3, D1) |
| A change that cannot be saved now | Waits and is saved later | Fails at once with the reason; the typed text stays in the field |
| Texts | "your sheet" | "your file" |
| Second paragraph in Settings | "Kept in the My details tab of your sheet, so anyone you share the sheet with can read them." | "Kept in the My details tab of your file, so anyone who can open the file can read them." |
| While Chrome withholds access, or the file has a problem | – | The popup still copies from the last good copy, without **Edit**; Settings shows the list as text |

A new Excel tracker is made with the tab and the six predefined names. A file without the tab, or with a blank one, gets it with the first change in Settings, never on a read. A tracker downloaded from Google Sheets brings its details along.

## 2. Data flow

Only the parts in **bold** are new. The rules for reading the tab and for each change are the shared ones in `src/tracker/details.ts` and `src/backends/ops/details-ops.ts`.

```mermaid
flowchart LR
  SET["Settings section"] -- "changeDetail, undoRemoval" --> TS["TrackerService"]
  TS -- "Google Sheets" --> Q["Queue"] --> GS["Sheets backend"]
  TS -- "Excel: at once, no queue" --> DW["Direct write"] --> XL["Excel backend<br/><b>changeDetail</b>"]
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

**D2. Changes are saved at once and never wait**, like every other change to an Excel tracker (Excel HLD E7). The alternative, a queue only for details, would be the one thing in an Excel tracker that waits.

**D3. A file whose `My details` tab is something else is refused when it is picked:** the job list itself has that name, or the name belongs to a chart sheet. The same rule already holds for `Statuses`, `Categories` and `Settings`. The alternative, refusing only the first change, tells the user weeks later.

## 4. What can go wrong

The changes are: a new text, a new detail, Remove, and Undo of a Remove. They share one path, so they share the answers unless one is named.

| Case | What the user sees | What happens to the data |
| --- | --- | --- |
| The save succeeds, its answer is lost | "Something went wrong. Try again.", then the list as it is in the file, within a second | Saved once. Nothing is sent again by itself. If the user repeats a new detail or a rename by hand, it is refused as already in the list. |
| The file is locked, moved, or Chrome withheld access | The reason and, for access, **Allow**. The section turns to plain text; when the file is back, so are the fields with the typed text. A removed detail comes back into the list. | The file is unchanged. |
| Two changes overlap, or one starts before the other ended | Both outcomes, a refusal beside a later success | One after another in the order made. As with Google Sheets, a change that builds on a refused rename is made under the name the row kept, and one that builds on a refused new detail ends with it, so neither can reach another row. |
| The page closes midway | Nothing more | Everything typed or asked for goes to the worker first. See the first limitation. |
| The worker stops midway | As for a lost answer | The file is replaced whole or not at all. A change that had not started is lost. |
| Another program changed the file | The file's list. "“GitHub” is no longer in your file." when the row is gone. | The change is applied to the new content, to the row that has the name now. Undo writes into the emptied row; when that row was filled or deleted meanwhile, the detail goes to the end of the list. When the name is back with another value, Undo is refused. |

**Known limitations**

- **Can lose data.** Text typed just before the last Stillhunt tab is closed: Chrome may withdraw access to the file with that tab, and nothing waits to be saved later. The user is not told. Leaving the field first, and seeing "saved", avoids it.
- **Can lose data.** Editing the file in Excel at the same moment can lose one side's change (Excel HLD §13). The user is warned in set-up and in Settings.
- **Can overwrite data.** Two people who change the same value in a synced file: the later one wins.
- A formula in a value is replaced by text when the value is edited in Settings, as with Google Sheets. Remove and Undo bring the formula back.
- Every Remove leaves a blank line in the tab (D1).

## 5. Testing

- The shared contract group for details runs on the Excel backend too. Its two cases that expect a deleted row get the Excel answer beside the Google one.
- Unit tests for each edit in a file made by hand: moved and own columns, a formula, a date, a blank line, a chart sheet of that name. Every untouched part of the file stays byte-equal.
- Service: direct writes with a refused rename before them, Undo after a restart of the worker, withdrawn access.
- One browser test: a new Excel tracker, a value saved, copied from the popup, removed and put back.
