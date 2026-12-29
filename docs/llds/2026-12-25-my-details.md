# My details

Date: 2026-12-25. What to know before changing the code of this feature. Extends the earlier LLDs; where they differ, this file wins. Requirements: [PRD](../prds/2026-12-25-my-details.md). Architecture: [HLD](../hlds/2026-12-25-my-details.md).

## 1. Rules that must not be broken

1. **Opening or reading never writes the tab.** `ensureSchema` and `sheet.read` know nothing about creating it; only `changeDetail` does.
2. **A change names the detail** and is planned on a table read right before the write. Never put a row number in a `DetailOp`.
3. **Every `DetailOp` finds its own result.** Run twice, it writes once. `test/contracts/backend/details.ts` runs each one twice on both backends.
4. **`log.keep` comes before the delete is sent.** The kept row is the only copy once the row is gone.
5. **Rows and columns that are not ours stay as they are**: rows without a name, repeated names, extra columns. A change writes one cell, or adds or deletes one row.
6. **Values are written as `stringValue`**, never `USER_ENTERED`. Name and Value get the `TEXT` format when the tab is created.
7. **`details` never reaches `sh:page`** (`contract/page-snapshot.ts` lists its fields one by one), and the two RPCs are not in the list a content script may call.
8. **The popup's copy happens in the click handler**, with `navigator.clipboard.writeText` looked up at that moment.

## 2. Files

| File | Holds |
| --- | --- |
| `src/tracker/details.ts` | `Detail`, `DetailOp`, `DetailChange`, `RemovedDetail`; limits, predefined names, the PRD's messages; `readDetailTab`, `parseDetails`, `applyDetailOp` (the list with a change on top). |
| `src/backends/ops/detail-ops.ts` | `planDetailOp(table, op, kept)` → `{ seed, table, edit }`: which cells, which row. `applyDetailEdit` for the memory backend and for the first write. |
| `src/backends/google-sheets/details.ts` | `changeDetail(session, op, log)`: fresh read, copy of the row before a delete, one `batchUpdate`. `detailColumnsRequest`: the text format. |
| `src/backends/google-sheets/sheet-state.ts` | `read({ details })` adds the tab to the load; `readDetails()` is the fresh read before a change. |
| `src/service/details.ts` | `toPendingDetail`, `toFailedDetail`, `dependentChanges`, and the stores `sh:removedDetails` (last 5 rows) and `sh:failedDetails`. |
| `src/service/failed-store.ts` | The capped "failed while nobody waited" list, shared with the board's `sh:failed`. |
| `src/service/contract/snapshot.ts` | `details`, `pendingDetails`, `failedDetails`; `shownDetails(snapshot)` is what every page shows. |
| `src/ui/popup/DetailsBand.svelte`, `copy-detail.svelte.ts` | The band, and whose copy outcome is on screen. |
| `src/ui/settings/details/controller.svelte.ts` | The section's rows, messages and Undo. |
| `src/ui/settings/details/rows.ts` | The rows and how they follow the list (`alignRows`). |
| `src/ui/settings/details/send-chain.ts` | One change at a time, asked again when the worker stopped, and what may still be sent when the page closes. |
| `src/ui/settings/details/queue-watch.ts` | Which queued changes were written, and which will never be. |
| `src/ui/settings/details/after-press.ts` | Holds the work of leaving a field until the mouse button is up. |
| `src/ui/settings/details/messages.ts` | The section's texts. |
| `src/ui/settings/details/DetailsSection.svelte`, `DetailRow.svelte` | Fields, focus, page events. |
| `src/ui/app/App.svelte` | `readHash`: the address `#my-details`. |

## 3. Details

- **`details` in the snapshot** has three states: a list, `null` (tab missing or blank: show the predefined names) and `undefined` (this copy never read the tab: show nothing). `freshSnapshot` treats `undefined` as stale, and the worker loads the tracker after an extension update, so `undefined` is short-lived.
- **Values are read as shown** (`FORMATTED_VALUE`), so a number typed into the sheet is copied the way the user sees it.
- **Removal, retried**: `kept` tells an earlier try reached the point of deleting. Fewer rows with the name than `kept.twins` means the delete worked; the same number and another value means the user changed the row, which is a `Conflict`.
- **Two reads before a delete**: the values of the tab, then the cells of the one row with their formulas, notes and formats. If the second read shows another name, the row moved and the plan is made again, three times at most.
- **Restore** goes `offset` rows below the detail it stood under, never past the next detail; without that detail, to its old row number. `RemovedDetail.data` stays in the worker: `toPendingDetail` takes it out.
- **Deleting the last row**: Sheets refuses to delete the last row that is not frozen, so a row is added in the same request.
- **A change can be in the queue twice**, when the worker stopped before it answered and the page asked again. `undoRemoveDetail` cancels every copy.
- **Dependent changes in the queue**: when an add, a rename or a restore is refused, later changes to the name it would have made are refused with it (`dependentChanges`), or they would hit another row with that name.
- **Rows keep their identity**: a `Row` has its own `id`, so a rename does not replace the field under the cursor. `alignRows` matches rows to the list by their saved name; a field nobody typed in follows the list, typed text stays.
- **A saved name must be true before rows are matched**, or a row takes over the value of another detail and saves it. So a snapshot waits while a change is sent (`later`), and a queued rename or add that leaves the queue without being `written` is taken back first (`takeBack`).
- **Optimistic list**: the section shows `shownDetails(snapshot)` with its own changes on top. A settled change stays in the chain until the next snapshot arrives, so nothing flickers in between.
- **A name and a value typed together** are two changes, the value first under the old name: it does not depend on the rename.
- **A refused change** puts the saved text back to what the sheet has and leaves the typed text in the field, so leaving the field again sends it again. A `Duplicate` becomes the row's own error.
- **Behind a refused Undo** nothing is sent. What was typed in the row that came back stays in it, as a new row without a saved name; the detail then comes back in a row with an id of its own. Behind a refused removal the changes are sent: the detail is still there.
- **Refusals add up** (`say`) until the user's next change, so a second one does not hide the first.
- **A press can lack a release**: the browser's own menus and lists swallow it. `after-press.ts` ignores the right button and also ends a press at the next key, at a move without a button, and when the window loses the focus.
- **A removal behind a refused rename** is sent again under the old name; behind a refused add there is nothing to remove.
- **Typing, then the bin of another row**: the typing is saved first (`afterPress.now`), or it would count as the next change and withdraw Undo.
- **Leaving a field**: `focusout` fires while `document.activeElement` is `body`, so `relatedTarget` tells whether the focus stays in the row. When only the window loses the focus it is the other way round. An error then stays hidden until the user is back.
- **Focus**: Undo after a removal; the row's remove button when the detail is back; **Add a detail** when there is neither.
- **`#my-details`**: `readHash` replaces it by `#settings` at once and remembers the request until a snapshot is there. A request that finds no tracker is dropped, so connecting one later still ends on the done step.

## 4. Testing notes

- `test/fakes/sheets` keeps formats, notes and formulas per cell and moves them with their row, so a contract test can compare a whole row before and after Undo.
- `e2e/fake-google.ts` is the stand-in for Google in the browser: a test that asks for the `google` fixture gets a token and an in-memory spreadsheet. `google.tab(id, title)` reads and edits it as the user would in the sheet.
- Happy DOM does not lay out: the popup's height and the place of the heading are checked in `e2e/my-details.spec.ts` only.
- A window that loses the focus is not covered by an automated test; Playwright pages always have it.
