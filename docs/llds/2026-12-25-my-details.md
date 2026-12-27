# My details

Date: 2026-12-25. What to know before changing the code of this feature. Extends the [initial LLD](2026-12-16-initial.md), the [add-page LLD](2026-12-17-add-page.md) and the [board LLD](2026-12-18-board.md); where they differ, this file wins. Requirements: [PRD](../prds/2026-12-25-my-details.md). Architecture: [HLD](../hlds/2026-12-25-my-details.md).

## 1. Rules that must not be broken

1. **Reading never writes the tab.** Only `changeDetail` and `createSheetsTracker` create it. Do not add it to `ensureSchema`, `inspect` or the formatting.
2. **A change carries a name, not a row.** The row is looked up on the fresh read inside `changeDetail`. Never send a row number from a page.
3. **One edit per change, only its cells.** Ignored rows, repeated names and extra columns stay as they are.
4. **Details never reach a content script.** Do not add them to `toPageSnapshot`, and keep `tracker.changeDetail` page-only.
5. **`pendingDetails` is always set by `publishedQueue`**, even when empty: `withQueue` spreads it over the stored snapshot, so a missing key would keep old entries. Detail changes are never in `pending` or `sh:failed`.
6. **Copying is separate from the form.** The band's code does not touch `createJobForm`, the draft or `ctl.status`.
7. **Live regions keep their elements.** The popup has one for outcomes; each Settings row has one `role="alert"` that is empty while the row is fine.

## 2. Tracker format (`src/tracker/details.ts`)

- `parseDetails(table)` → `Detail[]`, or null for a blank table; `parseTracker` then leaves `schema.details` out. A UI that has a schema without `details` shows `predefinedDetails()`.
- `detailRows` also gives each row's 0-based sheet row; `detailColumns` the two columns.
- `cleanDetailText` trims and joins lines. `detailNameProblem` and `detailValueProblem` return the message to show, or null; the op and the editor both use them.
- `overlayDetail(list, change)` is tolerant: a change that does not fit, or is already in the list, changes nothing. The same change may therefore be applied twice (the page's own copy and `pendingDetails`).

## 3. Backends

- `ops/details-ops.ts` `changeDetails(table, change)` → `{ table, edit, removed?, retry? }`. `retry` is the form of a removal or a restore for the try after one without an answer (`alreadyWritten`). `edit: null` means the sheet already says so and nothing is sent. Errors: `RowNotFound`, `Duplicate`, `SchemaInvalid`, each with the text the page shows.
- `restore` is refused as `Duplicate` only when the name is used above its place. A repeated name below was there before the removal and becomes an ignored row again.
- `google-sheets/details.ts`: a removal reads the tab once more with `FORMULA` before the delete, so Undo writes formulas back as formulas. Sheets refuses to delete the only row below a frozen header, so the grid grows by a row first.
- `SheetSession.read` takes `findDetails`, set by `load` only: a cached tab list without the tab is read again. `changeDetail` always reads the list fresh, for the grid size.
- `SheetSession.showDetails` replaces number and boolean cells in the two columns with the shown text. It costs a request only when there is such a cell.
- The fake API (`test/fakes/sheets/`) knows `deleteDimension`, formulas in `updateCells` and the text format of whole columns. `sheet(title)` gives a tab for hand edits; take it again after each write, since a batch replaces the spreadsheet.

## 4. Service

- `WriteOp` `changeDetail`. The validator accepts texts up to a sheet cell's 50 000 characters: the limits of a name and a value are the op's, which words them, and a removed row must come back whole.
- `freshSnapshot` refuses a copy with `pendingDetails`, like one with `pending`: the next load must be a real one.

- `detail-links.ts` holds what `ref` and `needs` mean. `DetailLinks` remembers refusals and removed rows for one worker's lifetime. A refusal ends the dependants that are queued (`discard` in `drain.ts`) and the ones that arrive later (`enqueue` in `tracker-service.ts`). Keep that check and the push in one step, without an `await` between them: otherwise a dependant can be queued just after its refusal, and nothing ends it.
- `tried` of a `remove` and `rows` of a `restore` are set by the backend's `sending` call only and stored with `WriteQueue.replace`; the validator drops them from a page's request. A queued removal without `tried` was never sent, whatever its `attempts` say: an offline try fails while reading the tab.
- `undoOfSent` in `detail-links.ts` turns a sent removal and its queued Undo into one restore. The restore is stored before the removal leaves the queue, so a worker that stops in between loses nothing.
- `TrackerService.write` queues writes in the order of the calls (`intake`).

## 5. Popup

- `Popup.svelte` announces through a writable `$derived`: it follows `ctl.status`, a copy's outcome replaces it, and when the outcome ends it is empty until the status changes, so older words are not read out again.
- The visible outcome in the band is `aria-hidden`. Tests that look for the words find them in the live region first.
- `DetailsBand.svelte` sets `--sh-control: 32px` for itself, so `.bar-inset` keeps one definition. The list's `max-height` is three rows; its padding, with a negative margin of the same size, leaves room for the focus ring inside the scroll box.
- Only the add form's `.body`, the confirmation's `.body` and the message views' `.body` may shrink. The footer and the band are `flex: none`.

## 6. Settings (`src/ui/settings/sections/details/`)

- `details-editor.svelte.ts` holds the state, `detail-ops.ts` the types and rules of what it keeps, `DetailsSection.svelte` the focus and pointer handling, `DetailRow.svelte` one row.
- An operation shows on top of the snapshot until the first snapshot after its answer (`settledOn`), so the list does not jump back between the answer and the storage event.
- `row-ids.ts` keeps a row's id by its folded name. A rename or an add moves the id to the new name before it is sent; a failure moves it back.
- `start` sends a change and `run` takes its answer; `chain` orders the answers, not the requests. `naming` finds the change a new one needs: the row's last add, rename or restore that has no answer or still waits in the queue.
- When an add or a rename fails, the later operations of the row are refused by the worker as well. The editor takes their text back into the fields with the failed one (`giveBack`) and ignores their answers.
- `leave` runs on `focusout` of a row. While the mouse button is down it waits for the click: an error under a row, or an empty row that goes, would move the target away from the pointer. The bin's click runs the waiting leaves of the other rows before the removal, because the next change ends Undo; the removed row's own is dropped with its text. The window losing focus is not leaving the row, but does save its text.
- Text left in a field is sent when the section unmounts and on `pagehide`.
- `RowNotFound` and `Duplicate` messages are shown word for word; other failures go through `describeOutcome` (`sections/outcome.ts`).
- `Section.svelte`: `description` takes several paragraphs; `focusable` lets a script focus the heading. The heading's `scroll-margin-top` keeps it below the sticky header.

## 7. Tests

- `test/contracts/backend/details.ts` runs against both backends. Requests, grid growth and formulas are in `google-sheets/details.test.ts`.
- `DetailsSection.test.ts` mounts the section over the real `TrackerService` and a memory tracker.
- `e2e/details.spec.ts` runs the built extension against the fake Sheets API: `e2e/pages/fake-google.ts` answers the worker's requests and stands in for `chrome.identity.getAuthToken`. The clipboard is a stand-in too.
