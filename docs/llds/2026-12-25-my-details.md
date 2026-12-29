# My details

Date: 2026-12-25. What to know before changing the code of this feature. Extends the [initial LLD](2026-12-16-initial.md), the [add-page LLD](2026-12-17-add-page.md) and the [board LLD](2026-12-18-board.md); where they differ, this file wins. Requirements: [PRD](../prds/2026-12-25-my-details.md). Architecture and failure cases: [my-details HLD](../hlds/2026-12-25-my-details.md).

## 1. Rules that must not be broken

1. **What a change means is decided in one place.** `planDetailOp` (`src/backends/ops/detail-ops.ts`) turns a change and a fresh table into one write, or refuses. Both backends execute its plan and add no rule of their own; the shared contract group is `test/contracts/backend/details.ts`.
2. **`ctx.starting()` runs right before the write is sent, never earlier.** It stores the row that is about to go and marks the queue entry `started`. Earlier, a retry would take a refusal for its own finished work; later, a lost answer could not be told from a refusal (HLD D5, D6).
3. **A change to the tab reads fresh metadata and the whole tab first** (`SheetSession.readDetails`). Never plan on the snapshot or on cached metadata.
4. **Nothing creates the tab except a new tracker and a user's change** (HLD D7). `ensureSchema`, `load` and the set-up preview must not know it.
5. **No detail reaches a content script.** `sh:page` is built field by field, the details RPCs are page-only (`src/service/validate.ts`, `worker.ts`), and neither gets a detail added.
6. **A page never gets a stored row.** `toPendingDetail` (`src/service/published.ts`) reduces `restoreDetail` to name, value and the name above.
7. **`applyDetailChanges` stays idempotent**: a list that already holds a change comes back unchanged. Written changes stay in `pendingDetails` until the next load, so each one is often applied to a list that has it.

8. **`shownDetails` returns null while the tab was never read.** Never fall back to the predefined names there: the user would fill in fields that are not empty in the sheet. A missing or blank tab is a different case, for which a load gives the predefined names.
9. **A refused change takes its followers along.** `WriteQueue.refuse` redirects or drops them (`detail-followers.ts`) in one update, before the refused entry leaves the queue.

## 2. The tab in Google Sheets

- `State.doc.tables.details` is there only when the read asked for it (`details: true`, only `load` does) and the tab exists. Undefined means a missing tab, and `parseDetails` gives the predefined names for it.
- A load that finds no tab in cached metadata refreshes the metadata once, so a tab added by hand is seen. A tracker without the tab therefore costs one more request per load.
- When the tracker itself lives in a tab named My details (a one-tab spreadsheet), that tab is never read as details.
- Value cells are written with `writeTextRequest` (a string plus the TEXT number format). Name cells are written as strings without a format.
- `growRequests` goes in front of a write outside the grid. The grid must keep one row below the frozen header, so removing the last of two rows adds one first.
- `create` formats the rest of the Value column in a second request: Sheets refuses nothing of the first when that one fails.
- A removed row is read with `WHOLE_ROW_FIELDS` and written back with only the fields it has. `cellsUnderHeader` puts each cell under the column title it had, so columns moved between the removal and Undo do no harm.
- `insertDimension` takes `inheritFromBefore: false` directly under the header, or the row would look like a header; past the last grid row Sheets accepts only `true`.

## 3. Service

- `undoRemoveDetail` has three answers. A stored row: its delete may have reached the sheet, so a `restoreDetail` is queued and takes the place of the removal if that still waits. No stored row but a waiting removal: it is taken out of the queue. Neither: "nothing to undo".
- `sh:removed` holds the last ten rows, each under its token and the tracker it came from. `connection.ts` clears it with the queue's failures.
- `freshSnapshot` treats a snapshot without `details` (stored before the feature existed) and one with `pendingDetails` as not fresh, so the next load reads the tab.
- A failed change is a `FailedWrite` of type `detail`. The board neither shows nor acknowledges it; the Settings section does both. Every refused change is recorded, and its outcome carries the record's `id`: `failures.ts` acknowledges it, unless the section is closed by then. While an answer is still to come the section shows no recorded failure, because it may be that answer.

## 4. Popup

- `controller.svelte.ts` decides what the band shows (`band`: the details with a value, and `edit`, `add` or no action; null hides it). `DetailsBand.svelte` only renders it.
- `copy-details.svelte.ts` calls the clipboard before its first `await`: Chrome gives the permission for the click only. The clipboard is looked up at the click (PRD §13.3).
- The outcome text in the band is not a live region. The popup has one, in `Popup.svelte`, and it announces the outcome.
- The form scrolls before the footer and the band do; the band keeps at most three rows of buttons in view.

## 5. Settings

- `details-list.svelte.ts` is the list; `DetailsSection.svelte` renders it and owns focus and timing. A `DetailRow` (`detail-row.svelte.ts`) has three views of its detail: `saved` (as in the sheet), `goal` (after everything sent) and the field texts. `typed` marks a field whose text was not sent or was refused, and a refresh never replaces such a text.
- Changes to one row run one after another on its `tail`, and each takes the name from `saved` when it starts. A change sent before Remove therefore still runs, on a row that has left the list.
- After every answer the list reads the stored snapshot and follows it; a copy with an older `loadedAt` is ignored. A row that is busy keeps what it shows.
- `leaving` holds the removals that are not answered yet, or a snapshot stored in between would bring the row back.
- `leaves` on a row lists the names it gives up while it is busy. A change that claims such a name (an add, a new name) waits for that row too.
- `ask.ts` sends the changes. A rejection without an error code means that the worker stopped: it loads, reads the list and answers done, queued or failed by what the list holds. A removal and Undo are sent once more instead: the worker knows them by their token, and with a repeated name the list cannot tell.
- `begin()` clears the last message and its Undo and returns the setter for the new message; an answer that arrives after a newer change started does not replace the newer text. A "Not saved yet" text follows its queue entry (`settle`): written, it turns into the normal one; refused or discarded, it goes, and so does Undo.
- While the main mouse button is down, leaving a field does not commit yet: an error line or a vanishing row would move the control under the pointer and the click would miss. Other buttons never hold a commit back, and a context menu or a key ends the press, because the page may not hear of a `pointerup` that a menu took. A click on Remove runs the held commits before the removal: the typed text is the older change, and committed later it would take the removal's Undo away.
- `focusout` without a new target can mean that the window lost the focus. The field is then still `document.activeElement`, and an empty new row stays.
- The heading's `scroll-margin-top` (`Section.svelte`) keeps it clear of the sticky header.

## 6. `#settings/my-details`

`sectionOfHash` (`src/ui/shared/app-view.ts`) reads the section, `viewOfHash` ignores it. `App.svelte` passes it down once, and when the section has the focus it replaces the address with `#settings`. A page on set-up leaves it for the section when its snapshot has a tracker, as Open board would; without one set-up stays.

## 7. Testing notes

- `e2e/pages/google.ts` is a stand-in for sign-in, Sheets and Drive around the fake Sheets API of the unit tests (`test/fakes/sheets/`). Call `google.connect()` once, before a page opens; `google.api.sheet("My details")` is the live tab.
- The Sheets client retries with a growing delay before a change counts as waiting, so an e2e assertion on "will be saved" needs about 15 seconds. A waiting change is tried again by the next load or change and when the worker starts.
- `google.stopWorkerAfterWrite()` stops the worker with the answer still open.
- The fake refuses what Sheets refuses here: a row outside the grid, deleting the last row that is not frozen, `inheritFromBefore` at the wrong end.
- `tracker.load` answers from a stored copy that is under 30 seconds old. A test that changes the sheet by hand uses Refresh in Settings to make the pages read it.
