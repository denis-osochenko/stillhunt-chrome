# My details

Date: 2026-12-25. Architecture of the My details feature. Requirements: [PRD](../prds/2026-12-25-my-details.md). Earlier architecture: [HLD](2026-12-16-initial.md). What to know before changing the code: [LLD](../llds/2026-12-25-my-details.md).

## 1. Overview

My details are name and value pairs kept in a `My details` tab of the user's tracker sheet. The toolbar popup copies a value to the clipboard with one click. Settings edits the pairs. Only the worker talks to Google, as before (initial HLD §2); the pages read the copy the worker keeps in `storage.local` and send their writes through the RPC map.

## 2. Storage

- The tab is titled `My details` with the header `Name | Value`. Rows below the header are details in sheet order. The tab is a side tab like `Statuses` and `Settings`.
- A new tracker is created with the tab, the header and the six predefined names with no values (`Full name`, `Email`, `Phone`, `LinkedIn`, `GitHub`, `Website`).
- An existing tracker is not changed on open or on read. A missing or completely blank tab shows the predefined names without values; the first detail write creates the tab with the predefined names and that write.
- Values are written as text, so a leading `+`, `0` or `=` is kept as typed.

## 3. Writes

Five writes: rename, set value, add, remove, restore (Undo). Each is a `WriteOp` queued like the Settings writes, so a write that cannot reach Google waits and is saved later. Each write reads the sheet afresh, finds the row by its name (case and spacing ignored, the first matching row counts), and changes only the cells or rows it needs. Remove deletes the row. Restore puts the row back after the detail named by the caller, or first when there is none.

## 4. Snapshot and the content script

- The worker's snapshot carries the details (`details`) next to the rows. The snapshot is the copy kept in `storage.local`.
- The page snapshot that the LinkedIn content script reads never carries details. The content script bundle must not contain the tab's title, so a test fails when it does.
- Detail writes do not appear among the pending or failed writes the board shows.

## 5. Popup

A band below the popup's footer in the header's pine colour. It lists one copy button per detail that has a value, in sheet order. A copy shows its outcome in the heading row for 2 seconds. **Edit** and **Add** open Settings at the My details section. The band's states follow the popup's states (PRD §5.3).

## 6. Settings

A My details section after Appearance. The rows are kept on the page while a write is waiting, then follow the snapshot. A removal can be undone until the next change in the section or until the page closes.

## 7. Routing

`options.html#my-details` opens Settings and scrolls to the section, with focus on its heading. The popup asks the worker to open it through `ui.openOptions`; the worker focuses an open Stillhunt page or opens a new one.
