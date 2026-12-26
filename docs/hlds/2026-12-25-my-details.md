# My details

Date: 2026-12-25. How the [My details PRD](../prds/2026-12-25-my-details.md) is built on top of the [initial HLD](2026-12-16-initial.md), the [add-page HLD](2026-12-17-add-page.md) and the [board HLD](2026-12-18-board.md). Where they differ, this file wins. "Initial §n" cites the initial HLD; "PRD §n" cites the My details PRD; "§n" cites this file.

## 1. Overview

| Capability | Where |
| --- | --- |
| The reading rules, the name rules and what a change does to the list | `src/tracker/details.ts` (pure) |
| Which row and cell of the tab a change writes | `src/backends/ops/details-ops.ts` (pure), both backends |
| The Sheets reads and writes of the tab | `src/backends/google-sheets/details.ts` |
| The list and the not-yet-saved changes in the snapshot | `src/service/` |
| Popup band: copy buttons, outcome, Edit and Add | `src/ui/popup/` |
| Settings section: save on leave, Add, Remove, Undo | `src/ui/settings/details/` |
| The address that asks for the section | `src/platform/app-page.ts`, `src/ui/app/App.svelte` |

There is no new permission, no new host and no new runtime context.

## 2. The tab

A tracker has a fifth tab, `My details`: a frozen header `Name | Value`, then one row per detail. Row order is display order. Value cells are written as strings with the plain-text number format, so a leading `+` or `0` survives and `=` is not a formula.

Reading: a row without a name is ignored, the first of two equal names wins (equal ignoring case and extra spaces), names and values are trimmed, and columns beyond `Value` are never touched. A missing or completely blank tab reads as `null`; a header-only tab reads as an empty list.

A new tracker is created with the tab and the predefined names. A tracker without the tab gets it with the user's first change, never on a read: the tab, its header, the predefined names and the change are one `batchUpdate`. A blank tab is filled the same way, after its grid has been grown to fit.

## 3. Writes

One RPC, `tracker.changeDetail` (pages only), carries one change: rename, value, add, remove or restore. It goes through the same write queue as every other write, so it waits while the sheet is unreachable and is refused for a view-only tracker.

A change addresses its row by name, not by row number: the backend reads the tab afresh and finds the row. A name that is gone writes nothing and answers `RowNotFound`; a new name that is taken answers `Duplicate`.

A change that gives a row its name (add, rename, restore) carries an id (`ref`). A change addressed to a name that is not confirmed yet cites it (`needs`). When the first is refused, the service refuses every change that cites it with the same reason, however late it arrives: the name may belong to another row. The refused ids are kept in `sh:refused` (storage.local, newest 50).

The RPC also names the tracker the page showed. If another one is connected by then, the change answers `Conflict` and nothing is written.

A write request that gets no reply may have been applied. The queue entry is marked `unconfirmed`, is run again with `retried` set, and can no longer be cancelled. A retried add that finds its row, a retried rename that finds only the new name, and a retried removal that finds no row with that name and value write nothing and answer success. Such a removal has no removed row to answer, so its Undo restores the name and value only.

A removal answers with the removed row (its cells with formulas, formats and notes, its place, and the name above it). A computed cell that nobody typed in, such as a spilled array result, is kept without a value, so the formula fills it again. Undo sends them back and the row returns where it was. Undo of a removal that is still queued cancels the queue entry instead. If that entry has run meanwhile, the restore names it (`removal`) and the service fills in the row it kept; if the removal was refused, its reason answers the Undo.

A restore whose name is in the tab again writes nothing: a row with the same value answers success, so a repeated restore adds no second row, and any other value answers `Duplicate`. Rows that already shared the removed name (`twins`) do not count.

## 4. Snapshot

`TrackerSnapshot.details` is the list as last read (`null` = no tab; absent = never read). `pendingDetails` lists the changes that are queued, or written but not yet reloaded. Pages show `shownDetails(details, pendingDetails)`, so a change is visible while offline. Applying a change that the list already shows does nothing.

`settledDetails` tells how each change that no caller was waiting for ended: its queue entry id and, if it was refused, why. The worker keeps the newest 20 in `sh:settled` (storage.local) and clears them, with `sh:refused`, along with the failed writes when the tracker changes. The row of the latest queued removal is stored there for Undo and is not part of the snapshot.

Content scripts never receive any of these fields: the page view is built from the rows only.

## 5. Popup

The band is built from the snapshot alone, so it works offline:

| State | Band |
| --- | --- |
| No tracker | None |
| Signed out or view-only | Copy buttons without Edit; none without values |
| Connected, with values | Copy buttons and Edit |
| Connected, no values | "Save what you paste often." and Add |

A click writes the value with `navigator.clipboard.writeText`. The outcome shows for two seconds and is announced through the popup's one live region. A stored copy without `details` counts as nothing filled in; the band itself never asks the worker for a load.

## 6. The section request

Edit and Add open `options.html#settings/my-details` through `openAppPage`, which reuses an open extension page. The app notes the request, puts the address back to `#settings` so the same request can be made again, leaves a set-up view that has a tracker behind it, and the section scrolls below the header and focuses its heading.
