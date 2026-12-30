# My details

Date: 2026-12-25. What to know before changing the code of this feature. Extends the [initial LLD](2026-12-16-initial.md), the [add-page LLD](2026-12-17-add-page.md) and the [board LLD](2026-12-18-board.md); where they differ, this file wins. Requirements: [PRD](../prds/2026-12-25-my-details.md). Architecture: [my-details HLD](../hlds/2026-12-25-my-details.md). "§n" cites this file; "M1"–"M14" cite PRD §13.1.

## 1. Rules that must not be broken

All rules of initial §1, add-page §1 and board §1 hold, with one exception: the My details tab is the only tab whose rows Stillhunt deletes (initial §1 rule 6). In addition:

1. **Reads never write the tab.** `load`, `ensureSchema`, `ensureFormatting`, `inspect` and the sort do not add, seed or format it (M6). Only `changeDetail` and `spreadsheets.create` write it.
2. **One change is one edit.** `details-ops.changeDetail` returns a single `DetailsEdit`. Never write the tab from a table diff: a cell the user filled with a formula or a date would be rewritten (M7, M11).
3. **Text goes out as `stringValue`.** `cellData` in `requests.ts` does it for every string. Never use `values.update` or `USER_ENTERED` for this tab (M9).
4. **The row is found by name on the read that belongs to the write.** Never send a row number from a page, and in the worker only as the last resort of a `restore` (M12).
5. **Names are compared with `fold`** (`src/tracker/keys.ts`) in the backend, in the overlay and in the controller.
6. **`shownDetails` is the one way a page gets the list** (`src/ui/shared/shown-details.ts`). Neither the band nor the section reads `snapshot.details` itself.
7. **`toPageSnapshot` stays an explicit list of fields.** Never spread the snapshot there: details would reach a job site (M14).
8. **The clipboard call is the first thing a click does.** An `await` before it can lose the user gesture. `navigator.clipboard` is read at the click, never stored in a variable at start.
9. **The popup keeps one region for outcomes.** The band writes no `role="status"` of its own.
10. **Values never go into messages, logs or `sh:failed`.** Names may.

## 2. Files

| File | Holds |
| --- | --- |
| `src/service/removed-rows.ts` | The rows kept for Undo (§5) |
| `src/tracker/details.ts` | Types, constants, `readDetailsTable`, `parseDetails`, `seedDetailsTable`, `applyDetailChange`, name and value checks, the texts of refusals |
| `src/tracker/parse.ts` | `TrackerTables.details?: Cell[][]` |
| `src/backends/types.ts` | `LoadResult.details`, `TrackerBackend.changeDetail`, the `changeDetail` variant of `WriteOp`, its case in `runOp` |
| `src/backends/ops/details-ops.ts` | `changeDetail(table, change, tried?)`, `applyDetailsEdit(table, edit)` for the memory backend |
| `src/backends/ops/table-ops.ts` | `TrackerDocument.tables` keeps `details` optional |
| `src/backends/memory.ts` | `load().details`, `changeDetail` |
| `src/backends/google-sheets/details.ts` | `changeDetails(session, change, opts)`, `detailsEditRequests`, the read of one row's cells |
| `src/backends/google-sheets/sheet-state.ts` | `read(…, { details: true })`, `State.details` |
| `src/backends/google-sheets/mapping.ts`, `api-types.ts` | `DETAILS_TITLE` in `tablesFromBatchGet`; `frozenRowCount` in `META_FIELDS`; `ROW_CELL_FIELDS`, `ROW_FIELDS` |
| `src/backends/google-sheets/backend.ts` | `load` returns details; `changeDetail` calls `changeDetails` inside `retryStale` |
| `src/backends/google-sheets/requests.ts`, `provision.ts` | The fifth sheet of a new tracker; `textColumnsRequest`; the best-effort text format |
| `src/service/queue/detail-writes.ts` | What the queue does for detail changes only: Undo and lost answers |
| `src/service/queue/ended-names.ts` | How the last changes that give a detail its name ended (§5) |
| `src/service/contract/tracker-rpc.ts`, `validate.ts`, `worker.ts` | RPCs `tracker.changeDetail` and `tracker.undoRemoval`, their validators and handlers |
| `src/service/contract/snapshot.ts` | `details`, `pendingDetails`, `endedNames`, `rev`, `FailedWrite.type` with `"detail"` |
| `src/service/queue/published.ts`, `src/service/queue/drain.ts`, `src/service/published-copy.ts`, `tracker-service.ts`, `stale-snapshot.ts` | §5 |
| `src/platform/app-page.ts`, `src/ui/shared/app-view.ts`, `src/ui/app/App.svelte`, `src/ui/settings/Settings.svelte` | §6 |
| `src/ui/kit/Section.svelte` | `description` of one or more paragraphs, focusable heading with a scroll margin |
| `src/ui/shared/shown-details.ts` | `shownDetails(snapshot)`, `settledDetails(snapshot)`, `filledDetails(snapshot)` |
| `src/ui/popup/DetailsBand.svelte`, `details-band.svelte.ts` | §7 |
| `src/ui/popup/Popup.svelte`, `controller.svelte.ts`, `services.ts`, `src/entrypoints/popup/App.svelte` | Mounting the band; `copy` and `openDetails` services |
| `src/ui/settings/my-details/` | `MyDetailsSection.svelte`, `DetailRow.svelte`, `kept-section.ts`, `controller.svelte.ts`, `removals.svelte.ts`, `row-errors.ts`, `sender.ts`, `status-line.svelte.ts`, `layout-hold.ts`, `answers.ts`, `detail-rows.ts`, `detail-text.ts` (§8) |
| `src/ui/settings/outcome.ts` | `describeOutcome`, shared by `sections/` and `my-details/` |
| `src/ui/board/state/controller.svelte.ts` | Skips `failed` entries of type `detail`: no toast, no acknowledgement |

`src/ui/settings/sections/` is at the 12-file cap, so nothing is added there. `backend.ts` and `table-ops.ts` are near the 450-line cap, so details code goes into the two new modules.

## 3. The list and the tab

### 3.1 `src/tracker/details.ts`

```ts
export interface Detail { name: string; value: string } // value "" = not filled in

export const DETAILS_TITLE = "My details";
export const PREDEFINED_DETAILS = ["Full name", "Email", "Phone", "LinkedIn", "GitHub", "Website"] as const;
export const DETAIL_NAME_MAX = 40;
export const DETAIL_VALUE_MAX = 500;
export const REMOVED_DATA_MAX = 200_000; // characters of RemovedDetail.data

export interface DetailsTable {
  blank: boolean; // missing, or no cell holds text
  columns: { name: number; value: number };
  rows: Array<Detail & { row: number }>; // listed details; `row` is the 0-based sheet row
  lastRow: number; // last sheet row with any text, 0 for a header-only tab
}
export function readDetailsTable(table: Cell[][] | undefined): DetailsTable;
export function parseDetails(table: Cell[][] | undefined): Detail[]; // blank: predefined without values
export function seedDetailsTable(): Cell[][]; // header and the predefined names
```

**Columns.** Row 1 is always the header, whatever it holds. The first header that folds to `name` is the name column and the first that folds to `value` the value column. A missing `Name` header means the first column that is not the value column. A missing `Value` header means the column right of the name column if its header is blank, else the first column after the last header. So a value is never written into a column that has another header, and no header is ever written into an existing tab.

**Cells.** A cell is read as its text, trimmed at both ends. A line break inside a value typed in the sheet stays and is copied. Rows with a blank name are skipped, and so is a row whose name folds to one already listed.

### 3.2 Changes

```ts
export interface RemovedDetail {
  name: string;
  value: string;
  after: string | null; // the listed detail above it, null when it was the first
  offset: number; // sheet rows below `after` (or below the header): 1 = directly under it
  row: number; // the 0-based sheet row it was deleted from
  twins: number; // other rows with the same name, ignored ones included
  data?: string; // backend-specific cells of the whole row, opaque to everyone else
}
export type DetailEdit = // what a page asks for
  | { kind: "set"; name: string; field: "name" | "value"; text: string }
  | { kind: "add"; name: string; value: string }
  | { kind: "remove"; name: string; seen?: string; waited?: true }; // the value the user saw; the page kept it for the name
export type DetailChange = DetailEdit | ({ kind: "restore" } & RemovedDetail);
export interface DetailAttempt { value: string; removed?: RemovedDetail } // what a try found before its request
export interface DetailResult { details: Detail[] }

export function applyDetailChange(list: readonly Detail[], change: DetailChange): Detail[];
```

`applyDetailChange` is the overlay for waiting changes and never throws: a `set` or `remove` of an unknown name, an `add` of a known or empty one and a rename to a taken or empty one return the list unchanged. A `restore` goes after `after`, or first when `after` is `null`, or last when `after` is gone.

| Check, on the trimmed text | Error | Message |
| --- | --- | --- |
| Empty name, also one of invisible characters only (its `fold` is empty) | `SchemaInvalid` | `Give this detail a name.` |
| Name over 40 characters | `SchemaInvalid` | `A name can have up to 40 characters.` |
| Value over 500 characters | `SchemaInvalid` | `A value can have up to 500 characters.` |
| Name listed on another row | `Duplicate` | `“GitHub” is already in the list.` |
| No row with the addressed name | `RowNotFound` | `“GitHub” is no longer in your sheet.` |

The texts are functions in `details.ts`, so the backend's message and the controller's own check cannot differ. The quoted name in `Duplicate` is the text the user typed. A rename that changes only case or spaces of its own name is allowed.

### 3.3 `details-ops.changeDetail(table, change, tried?)`

Returns `{ edit, details, attempt? }`, without `attempt` when nothing is to be written, or throws one of the errors above.

```ts
export type DetailsEdit =
  | { kind: "none" }
  | { kind: "seed"; table: Cell[][] }
  | { kind: "cell"; row: number; column: number; text: string }
  | { kind: "append"; row: number; cells: Cell[] }
  | { kind: "delete"; row: number }
  | { kind: "insert"; row: number; cells: Cell[]; data?: string };
```

| Change | On a blank or missing tab | On a tab with a header |
| --- | --- | --- |
| `set` | `seed` with the new text; `none` when nothing changes, so the tab is not created for it | `cell`; `none` when the cell already holds that text |
| `add` | `seed` plus one row | `append` at `lastRow + 1` |
| `remove` | `seed` without the row | `delete`, with `attempt.removed` |
| `restore` | `seed`; a predefined name gets its value back, another name is put in its place | `insert` |

- `details` is the list read back from the edited table, not the old list with the change applied. So removing the first of two rows with the same name lists the second one, as the next read would.
- **Row of a `restore`.** The row of `after` plus `offset`. With `after: null`, the header plus `offset`. When `after` is not listed any more, `row`. The result is never below `lastRow + 1` and never above row 1 (0-based). A row that has the name while the removal had left none, or one more than it had left (`twins`): `none` when one of them has the value too, else `Duplicate`.
- **`tried`** is the attempt of an earlier try without an answer. The change counts as made, and the edit is `none`, when: for a `remove`, no more rows have the name than `twins`; for an `add` or a rename, a row has exactly the new name and the attempt's value. For a `remove`, with or without `removed`, a listed row of that name with another value is a `Conflict`. A `set` of a value is written again. On a blank tab `tried` does not count.
- `append` and `insert` cells are placed by `columns`, so they are right in a tab with moved columns.

## 4. Google Sheets

### 4.1 Reading

- `SheetSession.read(freshMeta, { details: true })` adds the tab's range to the `values:batchGet`. Only `load` and `changeDetail` ask for it. `State.details` holds the tab's `SheetProperties`.
- When the cached metadata has no `My details` tab, `details: true` reads the metadata again. A tab added by hand is then seen on the next load, at the price of one small request per load on trackers without the tab.
- When a cell of the table is a number or a boolean, the tab is read once more with `FORMATTED_VALUE` and those cells take the displayed text. Unlike the main tab's `readShown`, a failure of this read fails the load: the last good copy stays, instead of a date copied as `46381`.
- A formula cell reads as its result. Editing it in Settings replaces the formula with text.

### 4.2 Writing

`changeDetails(session, change, opts)`: read, compute the edit, build the requests, `opts.sending(attempt)`, one `batchUpdate`. `sending` is awaited: what it stores must be there before Google can have made the change. `backend.changeDetail` wraps it in `retryStale`, which covers a tab that was deleted, recreated or added since the metadata was cached (`addSheet` answers 400 for an existing title) and a grid that shrank.

| Edit | Requests | Metadata dropped |
| --- | --- | --- |
| `none` | None | No |
| `seed` | `addSheet` with id max + 1 and no index when the tab is missing, `appendDimension` when a blank one is too small; `headerStyleRequests`; `textColumnsRequest`; `writeRowsRequest` of the whole table | Yes |
| `cell` | `updateCells` of one cell, `fields: "userEnteredValue"`; `appendDimension` first when the grid has no value column | Only when the grid grew |
| `append` | `appendDimension` for missing rows or columns; `updateCells` per filled cell | Only when the grid grew |
| `delete` | `appendDimension` of one row first when this is the only row below the frozen ones; `deleteDimension` | Yes |
| `insert` | `appendDimension` of one row first when the row is past the known grid; `insertDimension` with `inheritFromBefore: true` below row 2; `updateCells` of the row | Yes |

- `textColumnsRequest(sheetId, columns)`: `repeatCell` from row 2 down over the name and value columns, `numberFormat: { type: "TEXT" }`, `fields: "userEnteredFormat.numberFormat"`. Sent for a tab Stillhunt adds or seeds, never for a tab with a header.
- `append` writes the name cell and, when it has a value, the value cell. It writes no cell in the user's own columns.
- **Row data.** Before a `delete`, `GET spreadsheets/<id>?ranges='My details'!<n>:<n>&fields=` with `sheets(data(rowData(values(userEnteredValue,userEnteredFormat,note,textFormatRuns,dataValidation))))`. Its `values` array, as JSON, is `attempt.removed.data`. Over 200,000 characters it is left out (§10). An `insert` with `data` writes those cells from column A with the same five fields as mask; without it, name and value only.
- **An `insert` always sends `insertDimension`.** The known row count can be older than the sheet. Rows added by hand meanwhile then move down; writing at the place without inserting would replace them, and Google accepts such a write. The price is one blank row at the end of a full grid.
- Google refuses to delete every row that is not frozen, hence the extra row before such a `delete`. `META_FIELDS` includes `frozenRowCount` for it.

### 4.3 A new tracker

`createSpreadsheetBody` has the sheet `My details` last: `seedDetailsTable()` with the header style and `frozenRowCount: 1`. `createSheetsTracker` adds a batch with `textColumnsRequest`, in the same best-effort loop as the dropdowns.

## 5. Service

- **RPC** `tracker.changeDetail`: params `{ id, tracker, change: DetailEdit }`, and `tracker.undoRemoval`: params `{ id }`; result `WriteOutcome`, `PAGE_ONLY`. The op is `{ type: "changeDetail"; change: DetailChange }`, because `DetailChange` has its own discriminator. The page makes the id, a UUID, so that it can name a removal whose answer it never got. It is the id of the queue entry.
- **Order.** `write` and `undoRemoval` pass `arrive` first, which takes calls in the order they came however long each one reads. So an Undo sent right behind its removal finds it.
- **`tracker`** is `source.id` on the page; another current tracker answers `SWITCHED`.
- **Attempts.** `drain.ts` passes `sending`, which stores the attempt as `QueueEntry.tried` and a removed row with `stores.removed.keep`. The next try gets it as `tried`. A removal has `seen`, the value on screen when Remove was pressed, a text on its way included. `tried` is `{ value: seen }` when there is no attempt and the removal had to wait: in the page (`waited`), or in the queue, when its caller no longer waits for its answer (`awaited`: a retry, a new worker).
- **Removed rows** (`sh:removed`, `storage.local`): the last 5, each for 24 hours, with the target they were in; `find` answers only for the current target. Cleared where `sh:failed` is; `retry`, which runs at every worker start, deletes what is older. Not in `storage.session`: a content script can read it (M14).
- **Undo.** `undoRemoval` pushes a `restore` with `undoes: { id, found }` when it arrives. `found` says that the row in it is the one the removal took; otherwise it is what the list tells (`expectedRow`), for `pendingDetails` only. `runEntry` in `detail-writes.ts` skips a removal that has such an entry behind it, and looks the row up again for a `restore` that did not have it. `WriteQueue.undoFinds` puts what is found into the `restore`, so it can wait for longer than the row is kept; for a removal that is skipped this is its `tried.removed`. Without a row and without a waiting removal the answer is `NOTHING_TO_UNDO`.
- **`nameGoes`** answers `Conflict` before a change is queued when a waiting entry of the same tracker removes or renames (`freedName`) the detail it is for.
- **`endedNames`** (HLD §6.3). `EndedNames.add` notes every entry with a `givenName` that was written or refused, `cancelPending` excepted. `publish` puts the notes of the current target before what the stored snapshot of the same tracker has, newest first, 20 at most: `{ id, error? }`. A written one is noted before `refresh`, so it is stored with the list it led to; a refused one with the next stored snapshot.
- **`rev`** rises with every stored snapshot: one more than the stored one has, and at least the clock. A page can get the answer to `tracker.load` after a copy that was stored later, and leaves the older one alone.
- **Validator.** `kind` and `field` from their fixed sets. `text` of a name, and `name` of an `add`: 1 to 40 characters. `text` of a value, and `value` of an `add`: up to 500. Names that address a row: up to 50,000, a cell's own limit, because a name typed in the sheet can be long. New text has no line break. `id`: a UUID. Everything else, a `restore` included, is `BadRequest`, and unknown keys are dropped.
- **Publishing.** `publishedQueue` returns `pendingDetails` next to `pending`: the queued `changeDetail` entries of the current target, as `{ id, change }`, with `data` left out. It is always an array, so an old list never survives a re-store.
- **Drain.** After `runOp` of a `changeDetail`, `PublishedCopy.refresh(written, result.details)` stores the new list in the same write that drops the entry from `pendingDetails`. `toPendingWrite` answers `null` for it, so it leaves no `written` mark.
- **Loads.** `PublishedCopy.load` stores `LoadResult.details`. `staleSnapshot` keeps `details` for the same tracker, as it keeps `rows`. `emptySnapshot` has none.
- **Failures nobody waits for.** `toFailedWrite` records `{ type: "detail", key: fold(name), company: name }`: the field `company` is the text the user knows the change by. The board filters the type out before it toasts and acknowledges.
- `cancelPending` takes a waiting detail change like any other entry. The counts `pendingWrites` and `waitingWrites` include it, so the Tracker section and its Discard cover it.

## 6. Address and focus

```ts
// src/platform/app-page.ts; app-view.ts passes hashOf and the types on to the UI
export const SETTINGS_SECTIONS = ["my-details"] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];
hashOf(view, section?): string; // "#settings/my-details"
openAppPage(view, opts?: { onboarding?: boolean; section?: SettingsSection });

// src/ui/shared/app-view.ts
viewOfHash(hash): AppView; // by the part before "/"
sectionOfHash(hash): SettingsSection | null; // null for another view or an unknown name
```

- `App.svelte` keeps `section`, set from the address at start and on each `hashchange`. Once a snapshot is there: with a connected tracker it sets `onboarding = false` and `switching = false` and calls `onOnboardingFinished`; without one it clears `section`. This holds for `forceOnboarding` too, because an open install tab keeps `?onboarding=1` in its address.
- `Settings.svelte` takes `section` and `onSectionShown`. After mount and `tick()` it finds the heading by its id (`section-my-details`), calls `scrollIntoView({ block: "start" })` and then `focus({ preventScroll: true })`, and calls `onSectionShown`.
- `onSectionShown` clears `section`, replaces the address with `hashOf("settings")` through `history.replaceState`, and sets the `hash` state by hand, because `replaceState` fires no `hashchange`.
- `Onboarding.svelte` checks the sign-in when it starts. After the page has left set-up, a late answer changes nothing, the page title included.
- `Section.svelte`: the `h2` has `tabindex="-1"` and `scroll-margin-top: calc(var(--sh-header-h) + var(--sh-space-4))`. `description` is `string | readonly string[]`, one `p` each.

## 7. The popup band

```ts
export type Band =
  | { kind: "hidden" }
  | { kind: "empty" }
  | { kind: "list"; details: Detail[]; edit: boolean };
export function bandOf(view: View, snapshot: TrackerSnapshot | null): Band;

export interface CopyOutcome { name: string; ok: boolean }
export function createCopying(copy: (text: string) => Promise<void>): {
  readonly outcome: CopyOutcome | null;
  readonly announcement: string;
  copy(detail: Detail): void;
  destroy(): void;
};
```

- `bandOf` follows the table of my-details HLD §8. `edit` is `canWrite(snapshot)` in the `form` and `added` views and `false` in the others.
- `createCopying.copy` calls `copy(detail.value)` before anything else and takes a sequence number. When the promise settles, an outcome of an older number is dropped. Otherwise the outcome is set and the 2-second timer restarts. A `copy` that throws synchronously (no `navigator.clipboard`) counts as failed. `destroy` clears the timer.
- `announcement` is emptied when a copy starts and set after a `tick()`, so copying the same detail twice is announced twice. `Popup.svelte` shows it in its region while an outcome is up. When the outcome ends the region stays empty until `ctl.status` changes.
- `PopupServices.copy` is `async (text) => navigator.clipboard.writeText(text)`. `openDetails` is `openAppPage("settings", { section: "my-details" })`, followed by `close`.
- **Markup.** `<section aria-labelledby>` after the footer, inside `main`. The heading row holds the `h2` "My details" and, in one slot, Edit or the outcome text: "LinkedIn copied" or "Couldn't copy LinkedIn". The visible outcome text is `aria-hidden`: the region speaks it. With nothing filled in, "Save what you paste often." is under the heading and Add on the right. Each button has `aria-label="Copy LinkedIn"`, `title` with the value and an inline 14px copy icon that is `aria-hidden`; it is a check while "copied" shows. The whole button is the click target.
- **Style.** Ground `--sh-bar`, padding 12px on top and 16px at the sides and bottom, buttons wrapping with 8px gaps. The heading is 13px semibold in `--sh-bar-text`, Edit an underlined text button in `--sh-bar-muted`. The band sets `--sh-control: 32px` on itself, and its buttons use `.bar-inset` (8px corners, 14px semibold, faint tint, `--sh-bar-line` border), which looks the same in both themes. Copied: `--sh-paper` ground and border, `--sh-ink` text. Failed: `--sh-paper` border only. The border is 1px in every state. The list is `max-height: calc(3 * 32px + 2 * var(--sh-space-2))` with `overflow-y: auto` and enough inner padding, taken back by a negative margin, for the focus ring. A button has `max-width: 100%`, and its name `overflow: hidden` with an ellipsis. The heading row has one fixed height for Edit, the outcome and none.

## 8. The Settings section

### 8.1 Rows (`detail-rows.ts`, pure)

```ts
export interface Row {
  id: number; // local, never reused; the {#each} key
  saved: Detail | null; // as in the sheet; null for a new row
  name: string; // field text
  value: string;
  error: string; // under the row, "" = none
  wrong: "name" | "value" | null; // the field the error is about
  naming: Naming | null; // the change under way that gives the row its name
  kept: Kept; // what the user did meanwhile
  after?: string | null; // a row that Undo puts back: the detail above it
}
export interface Naming {
  id: string; // of the change
  name: string;
  value: string | null; // sent with the name, for a new detail and an Undo
  waits: boolean; // in the queue: the row says so
  seen: boolean; // a copy of the tracker had it, or was read after it
}
export interface Kept {
  name: string | null;
  value: string | null;
  remove: boolean;
  seen: string; // the value of the row when Remove was pressed
  action: number; // whose message it is
}
```

- `adopt(rows, list, nextId)` returns rows in the list's order. A row is matched by the fold of its `saved.name`, never by a name under way; a matched field takes the new text unless it holds unsaved text. A listed detail without a row belongs to the row whose name change made it, if name and value are the same and the old name is gone (`isMade`); else it gets a new one. A saved row that is not listed goes, unless its name is under way. Rows without `saved` stay at the end, except one with `after`, which has its place in the list.
- `withWaiting(rows, pending, nextId)` shows the name changes that wait and are not the page's own: a rename in its row, a new detail or an Undo as a row with `saved: null`.
- `standing(naming, pending, ended)` tells how a name change stands: `written` or `{ refused }` by `endedNames` only, `waits` while it is in `pendingDetails`, else `doubt`, or `unknown` as long as the copy can be older than the change.
- `keptNote(row)` is the note under the row while `naming.waits`: "Saved once the name is saved." or "Removed once the name is saved."

### 8.2 Controller (`controller.svelte.ts`)

| Event | What happens |
| --- | --- |
| Typing | The field text and nothing else. An error under the row stays until the next save attempt. |
| Leave a name, or Enter in it | Text unchanged: the field shows the trimmed text, no send. Empty, too long, or used by another row on screen: the error, no send. Else `set` name. On a new row nothing is sent until the row is left or Enter is pressed; then `add` with name and value. |
| Leave a value, or Enter in it | Unchanged: no send. Too long: the error. Else `set` value. On a new row that has no name: the name error, once the row is left. While the row's name has an error, the value waits for the name, then both go out, the value first. |
| Any of these, or Remove, while the name is under way | Kept in `row.kept`; nothing is sent. Kept texts and a kept Remove show at once. |
| Leave a new row with both fields empty | The row disappears. Moving between its own controls is not leaving it. |
| Add a detail | A new row at the end with focus in Name, or focus on the empty new row that is already there. |
| Remove | A saved row leaves the list, a new row is dropped without a send and focus goes to Add a detail. For a saved row: status "GitHub removed." with Undo, focus on Undo. |
| Undo | `tracker.undoRemoval` with the id of the removal. Then focus in the row's Name and status "GitHub put back." |

- **Sending** (`sender.ts`). A change goes to the worker when the field is left, for the name the row has in the sheet. The sender takes the answers in the order of the changes. The controller remembers the value on its way (`sent`) and the name in `row.naming`, so a field left twice is sent once, and a refused text is sent again the next time the field is left.
- **The end of a name change** comes with its answer (`done`, `failed`) or with a snapshot (`standing`). `nameWritten` gives `saved` the new name and takes over the row that the list showed for it meanwhile. `nameRefused` leaves `saved` as it was, with the error under the row for `Duplicate` and `SchemaInvalid`; a row that Undo should have put back goes. Then `release` sends what was kept: the value, then the name, and a Remove last, once that name is saved or refused too, so that Undo brings back what was typed. For a refused new detail only the Remove counts. In doubt nothing kept is sent, the texts stay in the fields.
- **A value that waited and is refused later** goes back into its field, unless something else was typed there (`queued`).
- **The page goes away** (`pagehide`): the section leaves the field and its row, which saves them.
- **A lost answer** (`lost`) is taken as if the change were made, with its message in the status line, and the page asks for `tracker.load`. The list that comes back decides. Undo stays.
- **After a send.** `done`: `saved` takes the new text, `adopt(result.details)`, status "GitHub saved." with the name as saved. `queued`: a value and a removal the same with the overlay list, a name stays under way; the text of `describeOutcome`. `Duplicate` and `SchemaInvalid`: the error under the row. `RowNotFound`: the message as is, without "Could not save:", and the list of the next snapshot. Anything else: `describeOutcome`, typed text stays, and a removed row comes back. `answers.ts` turns the worker's answer into the new list and the text.
- **The status line** (`status-line.svelte.ts`) shows the refusals since the last action, then the last outcome. A refusal is never replaced by a success that was already on its way.
- **The message of a success** never replaces the message of a later action: a slow save that ends after a Remove keeps "GitHub removed." on screen. A row whose removal has not run yet stays off the list that an earlier send brings.
- **Used by another row** means the name another row has in the sheet or on its way there, not text that is still being typed.
- **Snapshots** that arrive before the last answer are kept, and the last one is adopted then.
- **Unsaved text whose row went** from the sheet: the status line says that the detail is no longer there.
- **Remove and Undo** (`removals.svelte.ts`). Undo goes away at the next change of any row, not when a snapshot arrives, unless the snapshot says that its removal was refused. A click on Undo that saves the field it leaves still undoes. After a failed Undo it stays, so it can be tried again.
- **Enter and blur.** Enter during an IME composition (`event.isComposing`) is not a save. A blur after Enter finds the text unchanged.
- **Blur without leaving.** When the window loses focus, `document.activeElement` is still the field. Changed text is saved, but a new row does not disappear and "Give this detail a name." does not show.
- **Blur by a click.** An error that appears, or a row that disappears, on blur moves the button under the pointer, and the click is lost. The same goes for Undo and the text beside it, which the save of the field takes away. These changes wait until the click is over when a pointer is down: for the task after `pointerup`, because the click comes after it. A row that got the focus back meanwhile stays.
- **Waiting failures.** Entries of type `detail` in `snapshot.failed` are shown once in the status line as "A change to GitHub couldn't be saved: " and the reason, then acknowledged with `tracker.ackFailed`.

### 8.3 Components

- `kept-section.ts`: `openSection(services, snapshot, focus)` gives the section its controller, one per page. `close`, when the section goes from the screen, ends it, unless `ctl.keeps`: then it takes the snapshots itself until nothing is left to send, to show or to say, or the tracker changes. Texts and errors stay as they are, only empty new rows go. The next `openSection` gets the same controller. `beforeunload` asks while `ctl.keepsText`: a text that is not on its way, except in the row that has the focus, which `pagehide` saves.
- `MyDetailsSection.svelte`: `Section` with title "My details" and the two paragraphs of PRD §6; the column headings Name and Value once, `aria-hidden`; a list of `DetailRow`; the outlined "Add a detail" button and the status line with Undo below. `Settings.svelte` mounts it after `AppearanceSection`, keyed by the tracker's id, so typed text never crosses to another tracker.
- `DetailRow.svelte`: a grid `160px minmax(0, 1fr) var(--sh-control)`, the same below 720px. An empty value field has the placeholder "Not set". `aria-label` is "Name" for the name, "GitHub value" with the saved name for the value ("Value" on a new row), "Remove GitHub" for the bin button ("Remove" on a new row). The row's `role="alert"` paragraph is always in the page and tied to the field with `aria-describedby`; the field gets `aria-invalid`.
- The status line is as tall as one line when empty, so a message moves nothing. It is `role="status"` and is outside the branch that `canWrite(snapshot)` guards. Undo is next to it, not inside it.
- Read-only: a table with the headings Name and Value and the list as text, "Not set" in `--sh-muted` for an empty value.

## 9. Testing notes

**Test doubles.** The fake Sheets API throws on what it does not know, so it learns: `deleteDimension` for rows (400 when it would delete every row that is not frozen), `insertDimension` with fills, notes and formulas moving along, `repeatCell` of a number format on columns, `updateCells` with the mask of §4.2, a row's grid data in `spreadsheets.get`, `FORMATTED_VALUE` of any tab, and `details` in its seed and in `tables()`. The fake parses nothing in a `stringValue`, like the real API. `ContractSeed.tables.details` and a memory `data` of the row's cells as JSON let one contract group run on both backends.

| Test file | Cases |
| --- | --- |
| `src/tracker/details.test.ts` | Missing, blank, whitespace-only and header-only table; order; blank and repeated names (case, spaces, full-width letters); moved, missing and extra headers; number cells as text; limits at 40/41 and 500/501; every change through `applyDetailChange`, also on an unknown name |
| `src/backends/ops/details-ops.test.ts` | Each cell of the table in §3.3; `none` for the same text; append after an ignored last row; case-only rename; place of a restore with `after` moved, gone or `null`, and across ignored rows; the second of two equal names is listed after a removal; every change retried after a lost answer; a restore when the name is there; each refusal |
| `test/contracts/backend/details.ts` | Load on every tab state; every kind of change and the list it returns; each refusal leaves storage as it was; extra columns, ignored and repeated rows unchanged after every kind of change (M11); removing all details leaves a header-only tab that stays empty (M6); `load`, `ensureSchema`, `ensureFormatting`, `setSetting` and `insertRow` leave a missing tab missing and a blank one blank; the tracker's other tabs unchanged by a detail change |
| `src/backends/google-sheets/backend.details.test.ts` | The request body of each edit, `cell` with exactly one cell; `+48 555`, `007`, `=1+1`, `12.5`, `2026-12-25`, `TRUE` written as `stringValue` and read back equal (M9); the seed in one batch; the displayed text of a typed date, and a failed read of it; a full grid, also one that grew by hand after the metadata was cached; the only row that is not frozen; restore with a formula, a fill and a note in an extra column; tab added, renamed or recreated after the metadata was cached; read-only load |
| `src/backends/google-sheets/backend.create.test.ts` | Five sheets, `My details` last with six names and no values; text format sent; its failure keeps the tracker |
| `src/service/tracker-service.details.test.ts` | The published list before the reload; a failed reload keeps the new list; a queued change in `pendingDetails`, then written on retry in order; a cancelled one; `ReadOnly` queues nothing; `Forbidden` turns the tracker read-only; a late failure in `sh:failed` without its value; a switch drops the list; lost answers; Undo of a removal that was written, waits, ran since, or lost its answer; `endedNames` of a written, refused, waiting and cancelled name change, across a restart and a switch; `rev` |
| `src/service/contract/page-snapshot.test.ts`, `worker.test.ts` | A marker value in `details`, `pendingDetails` and `endedNames` is not in `sh:page`, `page.load` or any RPC open to a content script; `tracker.changeDetail` from a content script is refused (M14) |
| `src/service/validate.test.ts` | Each bound of §5, line breaks, a `restore`, unknown kinds, ids |
| `src/ui/shared/shown-details.test.ts` | No `details` reads as predefined; waiting changes in order; filled ones only; `settledDetails` without the names that wait |
| `src/platform/app-page.test.ts`, `src/ui/shared/app-view.test.ts`, `src/ui/app/App.section.test.ts` | Address with a section for a new and an open tab; unknown sections; heading focused; address back to `#settings`; a second request; from the board, from the last set-up step, from an unfinished Switch; no tracker |
| `src/ui/popup/details-band.svelte.test.ts` | Every row of HLD §8; 2 seconds; a second copy restarts them; a slow first failure after a fast second success; a missing clipboard; `destroy` |
| `src/ui/popup/DetailsBand.test.ts`, `Popup.details.test.ts` | Names, tooltips, icons, outcome text, one region for outcomes, focus stays on the button, tab order after the footer, Company focused first, the form draft and the `insertRow` params unchanged by a copy, band under the confirmation |
| `src/ui/settings/my-details/detail-rows.test.ts`, `controller.svelte.test.ts`, `controller.order.svelte.test.ts` | `adopt` with unsaved text, renamed, gone and new rows; each row of the table in §8.2 with each outcome; `withWaiting`, `standing`; what is typed or removed while the name is under way, with each end; snapshots during a send; Undo; a refusal beside a later success; a lost answer; when "Not saved yet" goes |
| `src/ui/settings/my-details/controller.service.svelte.test.ts` | The controller over the real service: random orders of actions, with lost answers and failed requests, end with one list in the page and the sheet; with rows of somebody else under the same names and a worker that stops, none of their rows is changed |
| `src/ui/settings/my-details/kept-section.test.ts` | Kept texts sent from the board, still there on the way back, a refusal seen on the way back, another tracker, Chrome's question |
| `src/service/queue/drain.stops.test.ts` | The worker stops after each storage write or request: the next one ends with the same sheet, and `endedNames` is never wrong |
| `src/ui/settings/my-details/answers.test.ts` | The new list and text of a written and a waiting change; the words of each refusal |
| `src/ui/settings/my-details/MyDetailsSection.test.ts` | Texts of PRD §6 word for word, accessible names, focus after Add, Remove and Undo, read-only without controls, the status line across a turn to read-only |
| `src/ui/board/state/controller.view.svelte.test.ts` | A failed `detail` is neither toasted nor acknowledged |
| `src/ui/styles/theme.test.ts` | Contrast of the band's text, muted text, button on its tint, and copied button, in both themes |
| `site/site.test.ts` | The homepage line of PRD §12, the two privacy statements, and the failed-changes line that names the detail |
| `e2e/details.spec.ts` | §9.1 |

### 9.1 E2E

Playwright routes the service worker's requests, so a spec can stand in for Google with `e2e/pages/google.ts`: `context.route` hands `sheets.googleapis.com` and the Drive file request to `createFakeSheetsApi().fetch`, and `ExtensionWorker` replaces `chrome.identity.getAuthToken` in the worker. The product has no hook for it (PRD §13.3). A stub set in the worker is lost when Chrome stops the worker, so a spec sets it right before it acts.

1. Popup at 360px with ten filled details: the footer and the band are inside 600px, the band shows three rows and scrolls, and only the form body scrolls.
2. A copy puts the exact value on the clipboard, shows the outcome for 2 seconds, keeps the typed form, and shows the failure text when `writeText` rejects.
3. Edit uses the open tab, also one that is still on the set-up page, and leaves the heading focused below the sticky header.
4. Against the stand-in: a value typed in Settings reaches one cell and the popup; Remove and Undo bring the row back with its extra column.
5. Offline, a value typed for a renamed detail is kept, survives the board, and reaches the renamed row.
6. A tab closed during a save, on Settings and on the board: every change and the text in the focused field reach the sheet.

### 9.2 Live and manual checks

`test/live/sheets.live.ts`: the texts of M9 round trip, a row with a formula, a fill and a note is deleted and restored, a header-only tab stays empty.

By hand, with a real account: copy into a page from the real toolbar popup, not a tab; both themes; a screen reader on a copy and on a removal; copying offline and after the sign-in lapsed; a change made offline and sent when back online; a tab made by hand with a date and a phone number; a spreadsheet shared as view-only.

## 10. Known gaps

HLD §15 lists what can lose or overwrite data. In addition:

- A tracker without the tab costs one small metadata read more per load (§4.1).
- An `add` that waits offline while another device adds the same name fails with `Duplicate` later. A value typed for it meanwhile ends with it.
- Undo does not bring back a row's height, smart chips, or formulas elsewhere that pointed at the deleted row.
- Leaving Settings while a save runs loses its message. The change itself goes on.
- A main table titled `My details` in a spreadsheet without a `Tracker` tab has no room for the details tab, and a change is refused by Google. The other side tabs have the same limit.
