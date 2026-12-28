# My details

Date: 2026-12-25. What to know before changing the code of this feature. Extends the earlier LLDs; where they differ, this file wins. Requirements: [PRD](../prds/2026-12-25-my-details.md). Architecture: [HLD](../hlds/2026-12-25-my-details.md).

## 1. Rules that must not be broken

1. **Details never reach a content script.** `toPageSnapshot` builds the session copy field by field; do not add `details` to it, to `sh:page` or to any message a content script receives. `page-snapshot.test.ts` and `e2e/details.spec.ts` fail if a saved value shows up there.
2. **Loading never writes the tab.** `load`, `ensureSchema`, `inspect` and opening a spreadsheet neither create nor fill `My details`. Only `changeDetail` writes it, and only `createSpreadsheetBody` creates it with a new tracker.
3. **A change names its row by the detail's name.** The row is found on a fresh read inside the write. Never keep a row number on the page between two writes; `restore` is the one change that carries one, the place the removed row had.
4. **One cell, one request.** Every `updateCells` of the tab holds one cell. A cell beside the changed one, an extra column and a row the reading rules skip are never written. The contract cases compare the whole stored tab after each kind of change.
5. **Values are text.** A value is written with `writeTextCellRequest` (`stringValue` plus the `TEXT` number format), never with `USER_ENTERED` parsing. A new way to write a value needs the "values that must stay text" contract cases to pass on both backends.
6. **Row deletion is allowed here and only here.** `deleteDimension` is sent for a removed detail's row of the `My details` tab. Initial LLD rule 6 stands for every other tab: no job row is ever deleted.
7. **The clipboard is written on a click, by the page, and never read.** `copyText` looks `navigator.clipboard.writeText` up at each call and does not try another method after a refusal. No `clipboardRead` or `clipboardWrite` permission is added; `test/guards/manifest.test.ts` pins the manifest.
8. **The addresses stay.** Settings at a section is `options.html#settings` plus the `sh:goTo` request; do not put the section into the hash or the query.
9. **The popup has one live region.** The band's outcome goes through the `role="status"` element at the top of `Popup.svelte`; the copy in the band's heading row is `aria-hidden`. A second `role="status"` with the same words would announce every copy twice.
10. **The words are fixed.** "LinkedIn copied", "Couldn't copy LinkedIn", "GitHub saved.", "GitHub removed.", "Give this detail a name.", "“GitHub” is already in the list." and "“GitHub” is no longer in your sheet." are quoted by PRD §13.2. The three name messages are built in `src/tracker/details.ts` only; the op and the editor both use them.

## 2. Files

| File | Holds |
| --- | --- |
| `src/tracker/details.ts` | `DETAILS_TITLE`, `DETAILS_HEADER`, `PREDEFINED_DETAILS`, `DETAIL_NAME_MAX` (40), `DETAIL_VALUE_MAX` (500); `Detail`, `DetailRow`, `RemovedDetail`, `DetailChange`; `cleanDetailText`, `sameDetailName`, `isBlankDetails`, `seedDetailsTable`, `parseDetailRows`, `resolveDetails`, `detailsOrDefault`, `filledDetails`, `detailNameError`, `detailChangeName`, `withDetailChange` and the three name messages. Pure. |
| `src/tracker/parse.ts` | `TrackerTables.details?`: the tab's raw cells. Not part of `parseTracker`. |
| `src/backends/ops/details-ops.ts` | `changeDetails(stored, change)` → `DetailsEdit { table, seeded, steps, removed? }`; `DetailStep` is `write`, `insertRow` or `deleteRow`, 0-based with the header at row 0. Throws `SchemaInvalid`, `Duplicate`, `RowNotFound`. Imports nothing from `table-ops.ts`. |
| `src/backends/types.ts` | `LoadResult.details?`, `TrackerBackend.changeDetail(change)` → `RemovedDetail \| null`, the `changeDetail` `WriteOp` and its `runOp` case. |
| `src/backends/memory.ts` | Keeps the tab in `doc.tables.details`; `changeDetail` stores the op's table. |
| `src/backends/google-sheets/details-tab.ts` | `detailRequests(state, edit)` → `{ requests, structural }` and `changeDetailOnce(session, change)`: read, op, one `batchUpdate`. `structural` is true for `addSheet`, a row insert or delete and grid growth, so the metadata cache is cleared. |
| `src/backends/google-sheets/sheet-state.ts` | `State.detailsTab?`; `read()` adds the tab's range to the batchGet and sets `doc.tables.details` only when the tab exists; `readDetailsShown` re-reads with `FORMATTED_VALUE` only when a name or value cell came back as a number or boolean. |
| `src/backends/google-sheets/requests.ts` | `writeTextCellRequest`; the fifth sheet of `createSpreadsheetBody`. |
| `src/backends/google-sheets/mapping.ts` | `tablesFromBatchGet` recognises the tab by title. |
| `src/service/contract/snapshot.ts`, `tracker-service.ts`, `stale-snapshot.ts` | `TrackerSnapshot.details?`, set from the load; kept in the stale copy of the same tracker, with the detail changes written just before the failed read applied to it. |
| `src/service/published.ts` | `toFailedWrite` records a failed `changeDetail` as a `FailedWrite` of type `changeDetail`. |
| `src/service/contract/tracker-rpc.ts`, `worker.ts`, `validate.ts` | `tracker.changeDetail` (page only), forwarded as a write; the `detailChange` validator. |
| `src/platform/clipboard.ts` | `copyText(text)` → `Promise<boolean>`. |
| `src/platform/app-page.ts`, `storage.ts` | `AppSection`, `openAppPage(view, { section })`, `takeSection()`, `onSectionAsked(cb)`, `SECTION_REQUEST_MS`; the `goTo` storage key (`sh:goTo`, local). |
| `src/ui/popup/details-band.svelte.ts` | `bandMode`, `bandDetails`, `outcomeText`, `OUTCOME_MS`, `createDetailsBand({ snapshot, copy })`. |
| `src/ui/popup/DetailsBand.svelte` | The band's markup and styles. |
| `src/ui/popup/controller.svelte.ts`, `Popup.svelte`, `services.ts` | `ctl.details`, `ctl.editDetails`; the band as the last child of `main`; `PopupServices.copy` and `openDetails`. |
| `src/ui/settings/details/editor.svelte.ts` | `createDetailsEditor({ rpc, snapshot })` → `rows`, `message`, `undoable`, `sync`, `type`, `add`, `commit`, `remove`, `undo`. |
| `src/ui/settings/details/DetailsSection.svelte`, `DetailRow.svelte` | The section, its read-only form and one editable row. |
| `src/ui/settings/shared/outcome.ts` | `describeOutcome`, used by `sections/` and `details/`. |
| `src/ui/settings/Settings.svelte` | Mounts the section after Appearance; takes the section request, scrolls and focuses. |
| `src/ui/kit/Section.svelte` | `more` (a second paragraph of the description) and `focusable` (heading with `tabindex="-1"` and a scroll margin below the sticky bar). |
| `src/ui/shared/services.ts` | `Services.sections { take, subscribe }`, wired in `src/entrypoints/options/App.svelte`. |

## 3. Details

- **Folders.** `src/ui/settings/sections/` is at its 12-file cap, so the section is a part of its own, `details/`. `describeOutcome` is used by two parts of the feature and therefore lives in the feature's `shared/` (source-layout LLD rule 3). `details/` and `sections/` do not import each other.
- **Blank and header-only tabs.** `isBlankDetails` is true for a missing table and for one without any cell content; only then are the predefined names shown and seeded. A tab whose only content is row 1 is an empty list and stays empty: a first change on it adds a row after the header.
- **Where a new row goes.** After the last row that holds anything in any column, not after the last detail: a row the reading rules skip is still the user's.
- **Undo's place.** `restore` inserts at the removed row's number, clamped to the rows in use, and refuses a name (`Duplicate`) only when a row that counts above that place holds it. A repeat further down does not refuse it: the restored row is the first again and the repeat stays ignored. `rename` and `add` likewise compare with the rows that count, never with ignored repeats. Below the header the inserted row inherits the format of the row above it, so its value cell is plain text before it is written.
- **The row as entered.** `RemovedDetail.entered` is the removed row in the backend's own shape, opaque to everything but that backend. The Sheets backend fills it (`SheetState.readEntered`, `ENTERED_ROW_FIELDS`) only when the row holds something beyond column B, and `restore` then writes those cells back in one `updateCells` with `userEnteredValue,userEnteredFormat`. When the read fails the row is removed with its values alone. The validator allows up to 100 cells and 200 000 characters of JSON.
- **Refused names.** A name is refused twice with the same function: by the editor before anything is sent (against the names on screen) and by the op on the fresh read (against the sheet). The second one catches a name added in the sheet meanwhile and comes back as a failed write under the row.
- **Validator bounds.** The current name of a row may be up to 1000 characters, because a name typed in the sheet by hand can be longer than Settings accepts and must still be addressable. New names and values are bounded at four times the op's limits; the op gives the exact message.
- **Snapshot timing in the editor.** The snapshot is read again after every write, done or refused, and may arrive before or after the RPC answers. The editor therefore updates the row from the write itself and treats a snapshot that arrives during a write as pending until the write is over (`behind`). While `pendingWrites` is above zero the list on screen is ahead of the sheet and no snapshot replaces it.
- **Focus.** A new row's Name takes focus after **Add a detail**. After a removal focus goes to **Undo**, or to **Add a detail** when no Undo is offered (a queued removal). After Undo it goes to the restored row's Name; after an Undo that did not go through it stays on **Undo**, which is kept.
- **Failed changes in the snapshot.** `snapshot.failed` is shared with the board. The board skips entries of type `changeDetail` (no toast, no acknowledgement); the editor takes only those, remembers the ids it has said and acknowledges them. Do not let either side acknowledge the other's entries.
- **The kept list after a failed read.** `withDetailChange` is applied once per drain, in `staleSnapshot`, to the copy stored before that drain. It is not applied on publish, because the written entries are published several times. A restored detail goes to list position `row - 1`, which is exact unless rows above it are skipped by the reading rules.
- **A refused write resets one row.** `take(force, reset)` in the editor overwrites typed text only in the row `reset`. Never rebuild the whole list from the snapshot while the user may be typing elsewhere.
- **A new row and focus.** `DetailRow` reports `leaving` when focus moves outside the row's fields. Name, Value and Remove all report their blur: the keyboard leaves a row through Remove, its last stop. A nameless new row is judged only then, so tabbing from Name to Value neither drops it nor asks for a name.
- **The band's button height** is 32px, set once as `--row` in `DetailsBand.svelte`; the list's three-row limit is computed from it. It is the stated exception to the popup's 44px controls (PRD §5.1).
- **Section request.** The request names the tab `openAppPage` brings to the front (`tabId`, from the same `getContexts` answer); `takeSection` compares it with `tabs.getCurrent()` and leaves a request for another tab in place, untouched. A request without `tabId` is for the tab being created and is taken by whoever reads it first. A request that is this page's is removed before it is judged, so a stale or malformed one cannot linger. `onSectionAsked` ignores the removal. A page with `?onboarding=1` is never chosen for a section. Write the key before `tabs.update`: the popup dies when it loses focus.
- **The status line outside the fields.** In `DetailsSection.svelte` the `role="status"` line is outside the writable branch. A `ReadOnly` refusal arrives together with a read-only snapshot, and the line must outlive the fields to say why.
- **Adding a section to ask for.** Add its id to `AppSection` and `SECTIONS` in `app-page.ts` and its heading id to `SECTION_HEADINGS` in `Settings.svelte`; typecheck fails until both are done. Give the section `focusable`.

## 4. Tests

- **Sheets fake.** `test/fakes/sheets/` knows the `My details` tab (seed `details`, `tables().details`), stores number formats on create, and supports `deleteDimension` for rows. It keeps formulas apart from values, answers a one-row read with `userEnteredValue` and `userEnteredFormat`, and moves formulas and shown texts with their rows on insert and delete. Hooks for this feature: `numberFormatAt`, `setNumberFormatAt`, `setFormulaAt`, `formulaAt`, `setShownAt`, `renameSheet`, `setRowCount`.
- **Contract.** `test/contracts/backend/details.ts` is part of the backend suite; a new backend must pass it.
- **End to end.** `e2e/pages/google-stand-in.ts` bundles `google-stand-in.entry.ts` with the Sheets fake and evaluates it in the service worker: `fetch` is answered by the fake and `chrome.identity.getAuthToken` gives a token. `google.details()` reads the tab as the fake stores it. `PopupPage.standInClipboard()` replaces `navigator.clipboard` before the popup's scripts run.
- **Timers.** The band's two seconds are tested with fake timers in `details-band.svelte.test.ts` and `Popup.details.test.ts`; the e2e test waits for the real ones once.
