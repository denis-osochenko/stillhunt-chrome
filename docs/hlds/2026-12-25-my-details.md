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
- `TrackerSnapshot.pendingDetails` lists the detail changes the loaded details do not show yet: the queued ones, and those written since the last successful load. It works like `pending` (board HLD §8.4) and is separate from it, because those are job rows and drive the board.
- `shownDetails(snapshot)` applies `pendingDetails` to the loaded list. The popup and Settings both use it, so a detail saved offline can be copied at once.
- `sh:page` is built field by field and has no details. The content script has no other source.

## 6. The popup band

The band belongs to the popup, not to the shared add form: the board's Add job dialog has none. What it shows depends on the snapshot only (`detailsBand`), and copying (`createCopier`) shares nothing with the form or its draft. The clipboard is a popup service, called inside the click, so it needs no permission. A clipboard that is missing or refuses gives "Couldn't copy"; there is no second method.

## 7. Settings

**The section.** `createDetailsEditor` keeps three things apart: the shown list, the text in the fields that is not sent yet (drafts), and the changes on their way (operations). A row has an id of its own that survives a rename, so the field in use keeps its focus. Changes are sent one after another, because a later one may address the name an earlier one gives.

**Removing is optimistic.** The row goes and Undo shows at once. Undo waits for the removal's answer, then restores the row, or takes the removal out of the queue when it is still waiting.

**The address.** `#settings/my-details` opens Settings at the section. Once Settings has scrolled to the heading and focused it, the address goes back to `#settings`: asking again is then a change the open page notices. A set-up view that is open over a working tracker gives way to the section.

## 8. Limits

- A removal that was queued and then written has nobody to take its answer. Undo pressed after that restores the name and the value, not the row's extra columns.
- A queued change that fails later (its row is gone, the name was taken) is dropped: the list goes back to what the sheet says, without a message.
