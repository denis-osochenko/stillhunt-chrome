# My details

Date: 2026-12-25. What to know before changing the code of this feature. Extends the [initial LLD](2026-12-16-initial.md), the [add-page LLD](2026-12-17-add-page.md) and the [board LLD](2026-12-18-board.md); where they differ, this file wins. Requirements: [PRD](../prds/2026-12-25-my-details.md). Design: [HLD](../hlds/2026-12-25-my-details.md).

## 1. Files

| File | Holds |
| --- | --- |
| `src/tracker/details.ts` | The rules both the pages and the backends use: predefined names, limits, reading the tab, the messages, `DetailChange`, `applyDetailChange`. |
| `src/backends/ops/details-ops.ts` | `planDetailChange(table, change, sent)`: the one edit of the tab a change needs, or the error that refuses it. |
| `src/backends/google-sheets/details.ts` | A plan as Sheets requests, and the read of a row's cell data before it is removed. |
| `src/ui/popup/DetailsBand.svelte`, `copy-detail.svelte.ts` | The band, and the outcome of a copy with its timer. |
| `src/ui/settings/details/` | The Settings section. The controller holds the rules, `message.svelte.ts` the message line and the end of queued changes, `row-texts.svelte.ts` the typed text and the errors by row id, `row-list.ts` the pure parts (which stored copy counts, waiting changes laid over it, row ids), the components only render. |
| `e2e/pages/google.ts` | `FakeGoogle`: the unit tests' fake Sheets API behind `context.route`, with a stubbed sign-in in the worker. |

## 2. Rules

1. **Details never reach a job site.** They are in `TrackerSnapshot.details` (`sh:snapshot`, extension pages only). `toPageSnapshot` picks its fields one by one; `page-snapshot.test.ts` fails when a detail gets through.
2. **Rows of this tab may be deleted.** It is the one exception to "No row deletion" (initial LLD §1, rule 6), and only for the row of the detail the user removed. Every other row and column stays as it is.
3. **A change names a detail, never a row number.** The row is looked up in the read made for that write.
4. **A name or value is written as `stringValue` in a cell formatted as text.** Not through `values:update`, not with `USER_ENTERED`: `=1+1` and `007` have to stay text.
5. **Nothing is written on open or on read.** `detailsOf` shows the predefined names for a missing or blank tab. `ensureSchema`, `inspect` and the formatting pass do not know the tab.
6. **A header-only tab is an empty list, a blank tab is a missing one.** Only the second is seeded.
7. **The clipboard is looked up at the click** and written before the first `await`, while the click still counts for Chrome.
8. **The messages are written once,** in `src/tracker/details.ts`: the page checks before it writes and the write op checks again, with the same words.

## 3. Details

- **A number or date typed by hand** comes back from the API as a number. `readShownDetails` (`sheet-state.ts`) makes one more read of the text the sheet shows, only when a Name or Value cell holds a number or a boolean.
- **A retried write** (an answer that got lost) must not be made twice, nor be refused because it was made. The number of tries does not tell: a try can end at its read. `QueueEntry.sent` is stored right before the write, and `alreadyMade` plans nothing if the sheet shows the result. `restore` needs no such note: it compares the number of rows with the name to `RemovedDetail.repeats`.
- **A new kind of `DetailChange`** also needs a case in `alreadyMade`, in `shows` (`row-list.ts`) and in `detailChange` (`validate.ts`).
- **The board shares the queue with the details.** `applyPending` and `ackFailed` on the board skip `changeDetails`; the Settings section acknowledges only those.
- **The tab can appear while the worker is alive.** `SheetSession.read` with `shownDetails` reads the cached tab list again when it has no My details tab. That is one more request per load for a tracker without the tab.
- **Blank rows at the end are not in a read.** The row of a `restore` can therefore be past the end of the table; `insertWrite` then writes into the free rows of the grid.
- **Undo puts the stored cells back.** `RemovedDetail.styled` is the row's `CellData` from before the removal, so formulas, formats, notes and dropdowns return too. When only that read failed, the plain values are written. The page makes a record of its own (`removedFrom`) for a removal that is queued; it knows no extra cells, blank rows or repeated names, so `sent.removed` replaces it as soon as a copy shows it.
- **Sheets refuses to delete the last row below a frozen header.** `deleteWrite` appends a row first when the grid is that small.
- **Older stored copies have no `details`.** `undefined` means "not known yet", `[]` means "none". For the first, the popup shows no band and the Settings section no fields, and both ask once for a load. `freshSnapshot` does not look at the field.
- **The answer to a change can arrive before the pushed snapshot.** The Settings controller reads the stored copy itself after each answer. `pickBase` takes the copy with the later load; with the same load time, the one that came last.
- **Changes that wait their turn outlive the section.** When the user goes to the board, the queued tasks still run, but Svelte freezes every `$derived` and runs no effect. Tasks therefore read rows through `readBase`, `readList` and `readEntries`, never through `base`, `list` or `entries`, and `readCopy` itself notices another tracker.
- **Leaving a field with a click** is handled just after the click, so that nothing moves under the pointer. `DetailsSection.svelte` holds what was left, for all rows, and runs it before a removal: a save sent after the removal would count as the next change and end **Undo**.
- **A task of the Settings controller can outlive its tracker.** After every `await` it goes through `readCopy(mine)` or compares `tracker`; `SWITCHED` ends it without a message.

## 4. Testing notes

- The contract group `test/contracts/backend/details.ts` runs against both backends. A new kind of change starts there.
- The fake Sheets API supports `deleteDimension` on rows, cell data of one row, notes and formulas on any tab; it throws on anything else.
- `connectGoogle(tables)` in an e2e test signs in and connects a tracker made of those tables. `google.details()` is the tab as rows of text, `google.writes()` the kinds of requests sent.
- `popup.stubClipboard()` replaces `writeText` before the popup opens.
