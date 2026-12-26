# My details

Date: 2026-12-25. What to know before changing the My details code, without reading the whole repo. Requirements: [PRD](../prds/2026-12-25-my-details.md). Architecture: [HLD](../hlds/2026-12-25-my-details.md). Earlier rules still apply: [initial LLD §1](2026-12-16-initial.md#1-rules-that-must-not-be-broken).

## 1. Rules that must not be broken

1. **The content script never gets details.** `toPageSnapshot` (`src/service/contract/page-snapshot.ts`) copies no detail. `tools/bundle-rules.ts` lists the tab title as a forbidden marker, so `npm run check:bundle` fails when the content script carries it.
2. **Reads never write.** Opening Settings, a load, and a reconnect never create or change the tab. Only a detail write does, and a missing or blank tab is created by that first write (`src/backends/ops/details-ops.ts`).
3. **Rows are found by name, through `fold`.** `detailRows` (`src/tracker/details.ts`) is the one place that decides which row counts: rows without a name are ignored and of repeated names the first counts. Reads and writes both use it, so a name found on read is the row a write changes.
4. **A write changes only what it needs.** Rename and set value write one cell. Add writes a row after the last non-blank row. Remove deletes the row, with the extra columns in it. Restore puts a row back after the named detail with its name and value only. Cells of other rows and ignored rows stay as they are.
5. **Values are text.** Sheets writes use `userEnteredValue.stringValue`, never `formulaValue`, so a value starting with `=` stays text. Do not switch a detail write to a formula or to a typed value.
6. **Format semantics live in `src/tracker` and `src/backends/ops` only.** The Sheets backend maps the op's change to requests; it does not decide what a rename means.
7. **Detail writes are `WriteOp`s.** They go through the write queue like `setSetting`, so an offline write waits and is retried. They are not `PendingWrite` or `FailedWrite` kinds: the board does not show them. Adding a kind is a snapshot change (`src/service/contract/snapshot.ts`).

## 2. Where things live

| File | Holds |
| --- | --- |
| `src/tracker/details.ts` | Names, limits, `Detail`, `detailRows`, `parseDetails`, `detailsTable`, validators and cleaning. Pure. |
| `src/backends/ops/details-ops.ts` | Pure ops over `TrackerDocument.tables.details`: rename, set value, add, remove, restore. Each returns the new document and the `change` the backend writes. |
| `src/backends/google-sheets/details.ts` | Maps a detail op to one fresh read, the op and one `batchUpdate`. `sideTabRequests` writes a missing tab. |
| `src/backends/memory.ts` | The same five methods over the document. |
| `src/backends/types.ts` | `LoadResult.details`, the five `TrackerBackend` methods, the five `WriteOp` variants. |
| `src/service/validate.ts`, `src/service/worker.ts` | Validators and handlers for `tracker.*Detail` and `ui.openOptions { section }`. |
| `src/service/tracker-service.ts`, `src/service/contract/snapshot.ts` | Snapshot `details`, kept on a failed load of the same tracker. |
| `src/platform/app-page.ts` | `MY_DETAILS_HASH`, opening or focusing the options page at `#my-details`. |
| `src/ui/popup/MyDetailsBand.svelte`, `copy.svelte.ts` | The popup band and copy outcomes. |
| `src/ui/settings/my-details/` | The Settings section, its state (`my-details.svelte.ts`) and the row rules (`my-details-rows.ts`). It sits in its own folder because `src/ui/settings/sections` is at its file cap. |
| `src/ui/shared/app-view.ts` | `MY_DETAILS_HASH` on the UI side and the hash routing. |

## 3. Behaviour to keep in mind

- **Undo** restores the name and value. The removed row's other columns are gone. The UI passes the name of the nearest detail above the removed one that is not being removed as `after`; `null` puts the row first, and an unknown `after` puts it last. Undo puts the row after the named detail, so a row the list ignores between the two is not put back at its old place.
- **A removed row with a repeated name:** after the first of two same-named rows is removed, the second becomes the counted row. Undo restores the removed row in its place, above the repeated one, so it counts again and the sheet is as it was. Undo does not check for a repeated name, because it is not a typed change.
- **Rows in flight:** the worker publishes its snapshot before it answers a write. The Settings section therefore keeps a row whose write is in flight (`DetailRow.pending`) and matches the published list to it through its pending names, so a snapshot that arrives first does not add or drop the row. A row being removed stays on the page until the sheet answers; a snapshot that still lists its detail keeps it, and a removal in flight does not take a row that a written row already matches.
- **Refused writes** are recorded in `sh:failed` under the detail's name, the name the row had before a rename (`toFailedWrite`). Settings shows each refused write once, oldest first, in its status line and acknowledges them; a row the sheet no longer has is named as gone. The board skips them.
- **Messages under a row:** a Name the list refuses holds back the Value of the same row, and the Name's message stays under it. A row whose typed text the sheet has dropped says so in the status line. A value typed in a row keeps its text when the sheet changes the name, and the other way round.
- **Typed cells:** a number or a boolean typed by hand in the Name or Value column is read as the text the tab shows, with one more read of the tab as the main tab does. A failed read keeps the raw text.
- **Limits:** a name is trimmed and up to 40 characters for a name the user types; a value is one line of up to 500 characters. A name the caller shows (the current name of a row) may be longer if the sheet was edited by hand, so it can still be changed or removed.

## 4. Tests

- Pure rules: `src/tracker/details.test.ts`, `src/backends/ops/details-ops.test.ts`.
- Backend contract: `test/contracts/backend/details.ts`, run by the memory and Sheets backends. Sheets-only cases in `src/backends/google-sheets/backend.details.test.ts`, against the fake Sheets API in `test/fakes/sheets/`.
- Service: `src/service/validate.details.test.ts`, `src/service/worker.details.test.ts`, `src/service/tracker-service.details.test.ts`, and the page snapshot test that proves the content-script copy has no details.
- UI: `src/ui/popup/MyDetailsBand.test.ts`, `src/ui/popup/Popup.details.test.ts`, `src/ui/popup/copy.svelte.test.ts`, and the section tests under `src/ui/settings/my-details/`.
