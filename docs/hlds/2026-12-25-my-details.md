# My details

Date: 2026-12-25. How the [my-details PRD](../prds/2026-12-25-my-details.md) is built on top of the [initial HLD](2026-12-16-initial.md), the [add-page HLD](2026-12-17-add-page.md) and the [board HLD](2026-12-18-board.md). Where they differ, this file wins. "§n" cites this file. Code for this feature cites `my-details HLD §n`.

## 1. Overview

| Capability | Where |
| --- | --- |
| Tab format: parse, predefined names, limits, how a change looks in the list | `src/tracker/details.ts` (pure) |
| A change of the tab: which cells or row it writes | `src/backends/ops/details-ops.ts` (pure) |
| The tab on a Google Sheet | `src/backends/google-sheets/details.ts` |
| Write path: `tracker.changeDetail`, queue, `pendingDetails` | `src/service/` |
| The list both pages show | `src/ui/shared/details.ts` |
| The band and copying | `src/ui/popup/DetailsBand.svelte`, `src/ui/popup/details.svelte.ts` |
| The Settings section | `src/ui/settings/sections/details/` |
| Opening Settings at the section | `src/platform/app-page.ts`, `src/ui/shared/app-view.ts`, `src/ui/app/App.svelte` |

## 2. Data flow

```mermaid
flowchart LR
  TAB[("My details tab")]
  BE["Sheets backend<br/>details.ts"]
  SW["Service worker<br/>TrackerService, queue"]
  SNAP[("storage.local<br/>sh:snapshot")]
  PAGE[("storage.session<br/>sh:page")]
  POP["Popup band"]
  SET["Settings section"]
  CS["Content script"]
  CLIP["Clipboard"]

  TAB -- "read with the other tabs" --> BE
  BE -- "schema.details" --> SW
  SW -- "schema.details, pendingDetails" --> SNAP
  SW -- "rows and tones, no details" --> PAGE
  SNAP --> POP
  SNAP --> SET
  PAGE --> CS
  POP -- "writeText on a click" --> CLIP
  SET -- "rpc tracker.changeDetail" --> SW
  SW -- "one change" --> BE
  BE -- "one batchUpdate" --> TAB
```

The popup only reads: it shows the stored snapshot, so copying works offline and after a lapsed sign-in. Only Settings writes.

## 3. The tab in the tracker format

- The tab `My details` is optional, like Categories. `TrackerSchema.details` is the parsed list in sheet order. It is absent when the tab is missing or completely blank, and an empty list when the tab holds only its header.
- `Name` and `Value` are found by header text, whatever their column. When the header does not name both, columns A and B are used.
- A row without a name, or with a name used higher up, does not count. Names are compared folded (case and spaces), like labels and companies.
- `inspect` does not list the tab as missing, and `ensureSchema` never adds it: opening a tracker writes no details.

## 4. Writing the tab

**A change names its detail, never its row.** `DetailChange` is `add`, `rename`, `setValue`, `remove` or `restore`. The backend reads the tab fresh, finds the row that has the name now, and answers `RowNotFound` when there is none. This is what makes a queued change safe to run days later.

**The table op plans one edit.** `changeDetails(table, change)` returns the new table and the one edit that leads to it: some cells of one row, a row deleted, a row inserted, or the whole new table when the tab is missing or blank. The memory backend keeps the table; the Sheets backend turns the edit into one `batchUpdate`. Ignored rows and extra columns are never part of an edit.

| Change | Requests |
| --- | --- |
| Name or value | `updateCells` of that one cell |
| Add | `updateCells` in the row after the last one, `appendDimension` first when the grid ends there |
| Remove | `deleteDimension` of the row |
| Undo | `insertDimension` and `updateCells` of the whole row |
| First change | `addSheet` (or the blank tab as it is), header style, text format, all rows |

**Text stays text.** Values are written as string values, so nothing is parsed or run as a formula. The columns of a tab the extension creates have the Plain text format, so what the user types there by hand is kept as typed too. In a tab the user made, a typed number, date or TRUE is stored typed by Sheets: such name and value cells are read again as the sheet shows them (`FORMATTED_VALUE`).

**Undo restores the row, not only the detail.** A removal answers with `RemovedDetail`: the detail, the one above it, and the whole row with its formulas. `restore` puts the row back below the detail it followed, wherever that is now.

**The tab can appear at any time.** Another browser or the user may add it while this worker holds a cached tab list. A load whose cached list lacks the tab reads the list again, which costs one metadata request per load until the tracker has the tab.

## 5. Service and snapshot

- `tracker.changeDetail` is a page-only RPC. It goes through the ordinary write queue, with its retries, its answer (`done`, `queued`, `failed`) and its read-only refusal. A removal's `done` result is its `RemovedDetail`.
- Settings sends every change at once, so it is in the persisted queue before the page can be closed. A change may carry a `ref`, and `needs`: the `ref` of the change it builds on (a value typed after a rename needs the rename, Undo needs the removal). When a change is refused, the ones that need it are refused with the same error and never touch another row that has the name. The exception is a change that was tried before and then ends in `Duplicate` or `RowNotFound`: the earlier try may have been written without an answer, so the ones that need it still run.
- A `restore` that needs a removal gets the removed row from the worker, so Undo brings back the extra columns even when it is pressed before the answer. When that removal is still queued and was never sent, neither of the two is written.
- **A write whose answer is lost.** Google may have done it, and it stays queued and runs again. Adding, renaming or setting a value a second time cannot do harm; taking out or inserting a row can, because a tab edited by hand may repeat the name. So just before a removal or a restore is sent, the queue entry gets the form to use next (`sending` of `changeDetail`): the row in question and how many rows have the name. The next try compares that count with the tab and writes only what is missing. An Undo that meets a removal sent without an answer takes this over from it: it puts the row back only when the removal took it out.
- `TrackerSnapshot.pendingDetails` lists the detail changes the loaded details do not show yet: the queued ones, and those written since the last successful load. It works like `pending` (board HLD §8.4) and is separate from it, because those are job rows and drive the board.
- `shownDetails(snapshot)` applies `pendingDetails` to the loaded list. The popup and Settings both use it, so a detail saved offline can be copied at once.
- `sh:page` is built field by field and has no details. The content script has no other source.

## 6. The popup band

The band belongs to the popup, not to the shared add form: the board's Add job dialog has none. What it shows depends on the snapshot only (`detailsBand`), and copying (`createCopier`) shares nothing with the form or its draft. The clipboard is a popup service, called inside the click, so it needs no permission. A clipboard that is missing or refuses gives "Couldn't copy"; there is no second method.

## 7. Settings

**The section.** `createDetailsEditor` keeps three things apart: the shown list, the text in the fields that is not sent yet (drafts), and the changes on their way (operations). A row has an id of its own that survives a rename, so the field in use keeps its focus. A change is sent as soon as its field is left, without waiting for the answers before it, so closing Settings loses nothing. Answers are taken in the order of the changes. A change of a row whose new name has no final answer says which change it needs (§5). A read-only tracker shows the details as text, and the line under the list stays: the refusal that found out about it is reported there.

**Removing is optimistic.** The row goes and Undo shows at once. Undo is sent at once too and needs the removal: the worker restores the row, or drops both when the removal still waits and was never sent (§5). Undo lasts until the next change. An edit that was left by clicking the bin of another row is sent before that removal, so it does not end its Undo.

**The address.** `#settings/my-details` opens Settings at the section. Once Settings has scrolled to the heading and focused it, the address goes back to `#settings`: asking again is then a change the open page notices. A set-up view that is open over a working tracker gives way to the section.

## 8. Limits

- The worker keeps removed rows and refusals in memory. When the browser stops it after a removal is written and before its Undo, and the page has not had the removal's answer or was told that it waits, Undo restores the name and the value, not the row's extra columns.
- A queued change that fails later (its row is gone, the name was taken) is dropped: the list goes back to what the sheet says, without a message.
