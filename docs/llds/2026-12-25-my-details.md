# My details

Date: 2026-12-25. What to know before changing the code of this feature. Extends the [initial LLD](2026-12-16-initial.md), the [add-page LLD](2026-12-17-add-page.md) and the [board LLD](2026-12-18-board.md); where they differ, this file wins. Requirements: [PRD](../prds/2026-12-25-my-details.md). Architecture: [my-details HLD](../hlds/2026-12-25-my-details.md).

## 1. Rules that must not be broken

All rules of initial §1, add-page §1 and board §1 hold, with one exception: rule 6 of initial §1 ("No row deletion") does not cover the `My details` tab, where Remove deletes the detail's row. In addition:

1. **Only a change creates the tab.** `load`, `open`, `ensureSchema`, `ensureFormatting` and `inspect` never write it, and `TrackerPreview.missingTabs` never names it. It is written by `changeDetails` and by `createSpreadsheetBody`, nowhere else.
2. **`null`, `[]` and `undefined` are three things.** `details: null` is a missing or blank tab (Settings shows the predefined names), `[]` is a tab with only its header (the user removed everything), `undefined` is a stored copy that says nothing about the tab. Never write `details ?? []`.
3. **A change names its row; the row is found on a fresh read.** No row number and no shown value is sent. The first row whose folded name matches is the row.
4. **One change touches one row.** A `set` writes one cell. No sort, no formatting pass, no rewrite of the table, and no cell outside the Name and Value columns, except that `restore` writes back the cells the row had.
5. **Values are strings in both directions.** They are written as `stringValue` with the text number format and copied as stored, with no trimming on copy. Only what the user types in Settings is trimmed.
6. **No detail in `storage.session`.** Content scripts can read it. `toPageSnapshot` stays a list of named fields.
7. **`applyDetailChanges` stays idempotent.** The list may be laid over a snapshot that shows some of the changes already.
8. **Typed text is never replaced by a snapshot** and never dropped on a failure (§8).

## 2. Files

| File | Holds |
| --- | --- |
| `src/tracker/details.ts` | `Detail`, `DetailChange`, `RemovedDetail`, title, predefined names, limits, `detailColumns`, `parseDetails`, `hasValue`, `cleanText`, `nameError`, `applyDetailChanges`, `shownDetails`, the messages (§3) |
| `src/tracker/parse.ts` | `TrackerTables.details?: Cell[][]`; `parseTracker` does not read it |
| `src/backends/ops/table-ops.ts` | `TrackerDocument.tables`: the four required tables and an optional `details` |
| `src/backends/ops/details-ops.ts` | `applyDetailChange(table, change)` (§4) |
| `src/backends/types.ts` | `LoadResult.details`, `TrackerBackend.changeDetails`, `WriteOp` `changeDetails` and its `runOp` case |
| `src/backends/memory.ts` | `load` returns `details`; `changeDetails` |
| `src/backends/google-sheets/mapping.ts`, `sheet-state.ts` | The tab in `tablesFromBatchGet`, `State.details`, the `details` read option (§5) |
| `src/backends/google-sheets/detail-rows.ts` | `changeDetails(session, change)`: requests for one change, the row's cells for Undo |
| `src/backends/google-sheets/requests.ts`, `provision.ts` | The fifth tab of a created tracker; `TEXT_FORMAT` |
| `src/service/detail-writes.ts` | `toPendingDetail`, `toFailedDetail`, `keepRemoved`, `removedDetailStore` |
| `src/service/contract/snapshot.ts` | `TrackerSnapshot.details`, `pendingDetails`, `PendingDetail`; `FailedWrite.type` includes `"changeDetails"` |
| `src/service/published.ts`, `drain.ts`, `tracker-service.ts`, `stale-snapshot.ts`, `stores.ts`, `connection.ts`, `draft-cleanup.ts`, `worker.ts` | Publishing, Undo, clean-up (§6) |
| `src/service/contract/tracker-rpc.ts`, `validate.ts` | The two RPCs and their validators |
| `src/platform/app-page.ts`, `src/ui/shared/app-view.ts`, `src/ui/app/App.svelte` | The section part of the hash (§7) |
| `src/ui/popup/details-band.svelte.ts`, `DetailsBand.svelte` | What the band shows, the copy state, the markup (§9) |
| `src/ui/settings/details/` | `DetailsSection.svelte`, `DetailRow.svelte`, `details-list.svelte.ts` (§8) |
| `src/ui/settings/shared/outcome.ts` | `describeOutcome`, used by `sections/` and `details/` |
| `src/ui/kit/Section.svelte` | Props `note` (second paragraph) and `focusable` (the heading gets `tabindex="-1"`) |

Near the line cap: `google-sheets/backend.ts` holds only the one-line `changeDetails` method and the `details` field of `load`; everything else is in `detail-rows.ts`.

## 3. Format (`src/tracker/details.ts`, pure)

```ts
export const DETAILS_TITLE = "My details";
export const DETAILS_HEADER = ["Name", "Value"] as const;
export const SEED_DETAIL_NAMES = ["Full name", "Email", "Phone", "LinkedIn", "GitHub", "Website"] as const;
export const DETAIL_LIMITS = { name: 40, value: 500 } as const;

export interface Detail { name: string; value: string }

/** A removed row, for Undo. `cells` belongs to the backend that made it; everyone else passes it on. */
export interface RemovedDetail {
  name: string;
  value: string;
  position: number; // place in the list of details, for the overlay
  row: number;      // 0-based row in the tab, header 0
  cells: unknown[]; // plain JSON
}

export type DetailChange =
  | { kind: "set"; name: string; field: "name" | "value"; text: string }
  | { kind: "add"; name: string; value: string }
  | { kind: "remove"; name: string; undoId: string }
  | { kind: "restore"; row: RemovedDetail };

export function detailsTable(): Cell[][];                                  // header and the predefined names
export function detailColumns(header: Cell[]): { name: number; value: number };
export function parseDetails(table: Cell[][] | undefined): Detail[] | null;
export function hasValue(d: Detail): boolean;                              // value.trim() !== ""
export function cleanText(s: string): string;                              // line breaks to spaces, trimmed
export function nameError(name: string, others: readonly string[]): string | null;
export function applyDetailChanges(base: Detail[] | null | undefined, changes: readonly DetailChange[]): Detail[] | null | undefined;
export function shownDetails(s: { details?: Detail[] | null; pendingDetails?: { change: DetailChange }[] }): Detail[] | undefined;
```

- **`detailColumns`**: the first cell whose `fold` is `name`, the first whose `fold` is `value`. If either is missing: `{ name: 0, value: 1 }`. Row 1 is the header whatever it says.
- **`parseDetails`**: `null` for `undefined` or a table with no non-blank cell. Otherwise one entry per row from row 2: the name is the cell's text, trimmed; the value is the cell's text as stored. A blank name is skipped; so is a name whose `fold` was seen.
- **`hasValue`** decides what the popup shows: a value of only spaces is no value.
- **`nameError`** checks an entered name against the other details: blank → "Give this detail a name.", `fold` equal to one of `others` → "“GitHub” is already in the list." with the name as the list spells it. `others` leaves out the row's own name, so changing only its case is a rename.
- **`applyDetailChanges`**: `undefined` stays `undefined`. With no change, `null` stays `null`; the first change on `null` starts from the predefined names. A `set`, `remove` of a name that is not there, an `add` or `restore` of a name that is there, and a rename to a name another detail has are skipped; when that rename is of a detail the same pass added or put back, the detail is dropped instead, since the list had both changes already. `restore` inserts at `position`, limited to the list's end.
- **`shownDetails`**: base plus waiting changes; `null` becomes the predefined names without values. `undefined` means "not known yet".

Messages, the only place they are written:

| Constant | Text |
| --- | --- |
| `NAMELESS` | Give this detail a name. |
| `taken(name)` | “GitHub” is already in the list. |
| `gone(name)` | “GitHub” is no longer in your sheet. |
| `saved(name)` | GitHub saved. |
| `removed(name)` | GitHub removed. |
| `restored(name)` | GitHub put back. |
| `UNDO_GONE` | This removal can't be undone any more. |
| `NO_TAB` | The My details tab is gone from your sheet, so the detail can't be put back. |
| `copied(name)` | LinkedIn copied |
| `notCopied(name)` | Couldn't copy LinkedIn |

## 4. The change on a table (`src/backends/ops/details-ops.ts`, pure)

```ts
export type DetailEdit =
  | { kind: "none" }
  | { kind: "cell"; row: number; column: number; text: string }
  | { kind: "append"; row: number; cells: { column: number; text: string }[] }
  | { kind: "delete"; row: number; removed: Omit<RemovedDetail, "cells"> }
  | { kind: "insert"; row: number; cells: unknown[] };

export function applyDetailChange(table: Cell[][] | undefined, change: DetailChange):
  { table: Cell[][]; created: boolean; edit: DetailEdit };
```

It returns a copy and throws a `TrackerError` with no result on a refusal.

| Step | Rule |
| --- | --- |
| Start | A missing or blank table is replaced by `detailsTable()` and `created` is true. `restore` is refused instead: `SchemaInvalid`, `NO_TAB`. |
| Find | The first row whose name folds to the change's `name`; none → `RowNotFound`, `gone(name)`. |
| `set` name | `cleanText`; `nameError` against the other counted rows → `SchemaInvalid` or `Duplicate` with its text. |
| `set` | The text equals the stored one → `edit: none` (no request). A blank value clears the cell. |
| `add` | `nameError` first. Row = index after the last row with a non-blank cell in any column, so ignored rows and the user's own notes are never overwritten. |
| `remove` | `position` counts the details before it; `row` is its index. |
| `restore` | Row = `min(row, rows up to the last non-blank one)`. A row at the old index, or the last non-blank one when the old index is past it, with the same name and value → `edit: none`: the insert already ran and its answer was lost. No duplicate check: a second row with the name may have been there all along, ignored. |

## 5. Google Sheets (`src/backends/google-sheets/`)

**Read.** `SheetSession.read(freshMeta, { details })` is asked for by `load` (`true`) and by `changeDetails` (`"strict"`); other writes do not read the tab.

- With `details` and a cached tab list that has no `My details`, the list is fetched again, so a tab made by hand is seen. This costs one small request per load until the tab exists.
- The tab is found with `findSheet` (case and spaces ignored), never the main tab, and its range joins the `values:batchGet`. `State.details` is `{ tab: SheetProperties | undefined; table: Cell[][] | undefined }`; the document's `tables.details` is the same table.
- A Name or Value cell that is a number or a boolean (a phone typed as `48555`, a date) is replaced in the table by the text the sheet shows, from one `values.get` with `FORMATTED_VALUE`, sent only when there is such a cell. When that request fails, a load keeps the raw text and logs a warning; `"strict"` fails the read, so a change is never applied to a name it could not read.
- The unformatted read gives a formula's result; its text is the value.

**Write.** `changeDetails` reads with fresh metadata (the grid size matters), runs `applyDetailChange`, and sends one `batchUpdate` inside `retryStale`.

| Case | Requests, in order |
| --- | --- |
| `created`, tab missing | `addSheet` (id as `sideTabRequests` picks it), `headerStyleRequests`, text format for columns A and B from row 2 (`repeatCell`), the whole table |
| `created`, tab blank | the same without `addSheet` |
| `cell` | `updateCells` on the one cell |
| `append` | `updateCells` on the Name and Value cells of the row, blank value included |
| `delete` | `deleteDimension` of the row |
| `insert` | `insertDimension` at the row, then `updateCells` with the stored cells |

- **Cell data**: `{ userEnteredValue: { stringValue }, userEnteredFormat: { numberFormat: { type: "TEXT", pattern: "@" } } }` with the fields `userEnteredValue,userEnteredFormat.numberFormat`. The API does not parse a `stringValue`, so `=1+1` is text; the format keeps it text when the user edits the cell by hand. A cleared cell has `userEnteredValue` only.
- **Grid**: rows or columns the change needs beyond `gridProperties` are added first with `appendDimension`. Google refuses to delete the last row that is not frozen, so a `delete` in a grid of two rows appends one first.
- **The row for Undo**: before `delete`, `spreadsheets.get` with `ranges='My details'!n:n` and `ROW_CELL_FIELDS` (`sheets(data(rowData(values(userEnteredValue,userEnteredFormat,note,textFormatRuns,dataValidation))))`, `api-types.ts`). `cells` is that `values` array. If this read fails, nothing is deleted. The `insert` writes the same fields back, so the user's own columns, formulas and notes return.
- **`inheritFromBefore`** is false for row 1 (right under the header) and true elsewhere, so a row never takes the header's style.
- `created` and `remove` together: the cells for Undo come from the predefined table.

**New tracker.** `createSpreadsheetBody` adds the tab last, with `detailsTable()` and the text format on the cells it writes. `createSheetsTracker` sends one more best-effort batch with the `repeatCell` for the two columns. A failure there changes nothing for our own writes, which carry the format with each cell.

**Memory backend.** Same op; `delete` keeps the row's `Cell[]` as `cells`.

## 6. Service (`src/service/`)

- **Load**: `loadNow` copies `LoadResult.details` (`Detail[] | null`, always present) into the snapshot. `staleSnapshot` carries the field over for the same tracker. `emptySnapshot` leaves it out. `freshSnapshot` refuses a copy without it, and one that lists `pendingDetails`.
- **Publishing**: `publishedQueue` returns `pendingDetails` beside `pending`, by the same rules (board HLD §8.4): entries of the current target in queue order, `written: true` ones kept until a load succeeds. `PendingDetail` is `{ id; change; written?: true }`; a `restore` is published with `cells: []`. The queue counts include detail entries.
- **`changeDetails`** goes through `TrackerService.write` like every op: view-only is refused, the entry is stamped with the target, the drain reloads afterwards. The outcome's `result` is `null`: the removed row stays in the worker.
- **`keepRemoved(store, entry, result)`**: called by the drain after a `changeDetails` op ran. A `remove` stores `{ undoId, target, row }` under `sh:removedDetail`, replacing the last one; any other kind clears the key. A storage failure is logged and does not fail the write.
- **`undoDetail({ undoId })`**: on the serial chain, (1) a queue entry with this removal → remove it, publish, `done`; (2) the kept row has this `undoId` and the current target → `write({ type: "changeDetails", change: { kind: "restore", row } })`; (3) neither → `failed`, `Conflict`, `UNDO_GONE`. The write of step 2 starts after the chain step ends, because `write` takes the chain itself.
- **Failures nobody waits for**: `toFailedWrite` answers for `changeDetails` too: `key` is the folded name, `company` the name (`add`: the entered one; `restore`: the row's). The board's message reads "A change to GitHub couldn't be saved: …".
- **Clearing `sh:removedDetail`**: `connection.ts` beside every `failed.clear()`, `registerDraftCleanup` on `runtime.onStartup`, and `dropSnapshot` in `worker.ts`.
- **Validators** (`validate.ts`): `set` (`field` is `name` or `value`; `text` up to 40 or 500), `add` (name 1 to 40, value up to 500), `remove` (`undoId` a UUID). The `name` that addresses a row may be up to 5,000 characters, because a name typed in the sheet has no limit. `restore` is a `BadRequest`.

## 7. Navigation

- `app-page.ts`: `type SettingsSection = "my-details"`; `hashFor(view, section?)` gives `#settings/my-details`; `openAppPage(view, { onboarding?, section? })` sets it on both paths. `app-view.ts`: `hashOf` delegates to `hashFor`, `viewOfHash` compares the part before `/`, `sectionOfHash(hash)` returns the section or `undefined` for an unknown one.
- `App.svelte` passes `section` to `Settings.svelte`. An effect in `Settings` runs once the section is mounted: `scrollIntoView({ block: "start" })` on `#section-my-details`, `focus({ preventScroll: true })`, then `onSectionShown()`. The heading's `scroll-margin-top` is the header height plus `--sh-space-4`.
- `onSectionShown` calls `history.replaceState` with the same path and query and `#settings`, and updates the `hash` state. Without it, a second **Edit** would ask Chrome for the address the tab already has: no `hashchange` fires and nothing moves.
- When `sectionOfHash(hash)` is set and the snapshot is configured, `App` clears `switching`, sets `onboarding` to false and calls `onOnboardingFinished` (it drops `?onboarding=1`). Without this, a page left on set-up's last step would show that step.

## 8. Settings section (`src/ui/settings/details/`)

`details-list.svelte.ts`:

```ts
interface ListRow {
  id: number;            // stable while the row is on screen; the #each key
  saved: Detail | null;  // what the sheet has or a queued change will give it; null: not written yet
  name: string;          // the text in the field
  value: string;
  error: string;         // shown under the row, "" = none
  errorField: "name" | "value" | null; // the field the error is about
}
function createDetailsList(o: { rpc: Services["rpc"]; snapshot: () => TrackerSnapshot; newUndoId?: () => string }): {
  readonly rows: ListRow[] | undefined;                   // undefined: not known yet
  readonly message: string;                               // the line under the list
  readonly undo: { name: string } | null;
  input(id: number, field: "name" | "value", text: string): void;
  commit(id: number, field: "name" | "value"): Promise<void>; // blur or Enter
  leave(id: number): void;                                // focus left the row
  add(): number;                                          // the id of the empty row
  remove(id: number): Promise<void>;
  undoRemove(): Promise<number | null>;                   // the row to focus
};
```

- **Merging a snapshot.** Rows are matched to `shownDetails(snapshot)` by folded name: first all rows by the saved name, then the rest by the name a save in flight asks for, so a row typed into the sheet under that name does not take the renamed row's place. The list carries the worker's waiting changes, so `saved` follows it only for a row matched by its saved name, and only for the fields with no save in flight. It changes for a field in flight when the save is answered as applied or queued. After a refusal or a failure the list is merged again. Binding `saved` to a change that is then refused would send the next change to another row. A field whose text the user did not change (`input` was not called since the last save) follows the snapshot. Order is the snapshot's; rows not written yet stay at the end. A row that left the sheet goes away, unless it has unsaved text: then it stays until its save answers.
- **`commit`** does nothing when the field was not changed. `cleanText` first, then `nameError` for the name against the other rows on screen, `saved` names included. An error is shown under the row and nothing is sent. While a row has a name error, its value is kept and sent after the name is fixed. A value over 500 characters (from the sheet, `maxlength` stops only typing) gets "Use up to 500 characters.", a name over 40 "Use up to 40 characters.".
- **A row not written yet**: a valid name sends `add` with the value typed so far. No name but a value: "Give this detail a name." when focus leaves the row. Neither: the row disappears in `leave`. Moving from Name to Value inside the row is not leaving.
- **Sending**: one promise chain for the section. The row's saved name is read when its turn comes. The text is marked as sent, so the blur that follows Enter sends nothing.
- **Enter** commits unless `event.isComposing`. **Undo** goes away with the next change that is sent, and a removal answered after a later change was sent offers none: the worker drops the kept row when that change runs. A failed Undo is offered again unless a change was sent since or the answer is `UNDO_GONE`. The button shows only when `canWrite(snapshot)`.

| Answer | Row | Line under the list |
| --- | --- | --- |
| `done` | saved side updated | `saved(name)`, `removed(name)` with Undo, `restored(name)` |
| `queued` | as `done`; the snapshot's `pendingDetails` keep it | `describeOutcome(outcome)`; a removal: `removed(name)`, then that text, with Undo |
| `failed` `Duplicate`, or `SchemaInvalid` for a name | text kept, the message as the row's error | unchanged |
| `failed` `RowNotFound` | dropped, the current list shows | `gone(name)`, nothing before it |
| `failed`, anything else, or the RPC throws | text kept; a removed row comes back | `describeOutcome(outcome)` or `describeError(e)` |

- `snapshot.failed` entries of type `changeDetails` go to the line under the list as "A change to GitHub couldn't be saved: …" and are acknowledged with `tracker.ackFailed`, each once.

`DetailsSection.svelte` and `DetailRow.svelte`:

- `Section` with title `My details`, the two paragraphs of PRD §6, `focusable`. Order in `Settings.svelte`: after `AppearanceSection`, before `LabelsSection`.
- A grid of `160px minmax(0, 1fr) var(--sh-control)` at every width; the column headings are hidden from assistive technology because each field has its own name: `aria-label` "Name", "GitHub value" (the saved name) or "Value", and "Remove GitHub" ("Remove" on a row not written yet).
- The row's error is a `role="alert"`; the field it is about links to it with `aria-describedby` and has `aria-invalid`. The line under the list is a `role="status"` that is always in the page, outside the writable branch: a change refused because the file became view-only must still say so.
- Focus: **Add a detail** → the row's Name; **Remove** → **Undo**, or **Add a detail** when the row was not written yet; **Undo** → the Name of the row put back, or **Undo** again when it failed; a removal that failed → its remove button.
- `!canWrite(snapshot)`: a `<dl>` of `shownDetails(snapshot)`, never of the rows on screen (they hold typed text that was refused), with "Not set" for an empty value. `rows === undefined`: "Your details show once the tracker has been read.", no controls.

## 9. Popup band (`src/ui/popup/`)

```ts
type Band =
  | { kind: "hidden" }
  | { kind: "list"; details: Detail[]; edit: boolean }
  | { kind: "empty" };                                   // "Save what you paste often." and Add
function bandFor(view: View, snapshot: TrackerSnapshot | null): Band;

type Copy = { name: string; ok: boolean } | null;
function createCopier(write: (text: string) => Promise<void>): { readonly last: Copy; copy(d: Detail): Promise<void>; destroy(): void };
```

- **`bandFor`**: `loading` and `setup` → hidden. Details = `shownDetails(snapshot)` with a value; `undefined` → hidden. Editable = `canWrite(snapshot)` and the view is not `signin`. Some details → `list` with `edit` = editable. None → `empty` when editable, else hidden. The `added` view needs no case of its own.
- **`createPopup`** gains `band`, `copier` and `openDetails()` (`services.openDetails()`, then close; the draft is flushed on `pagehide` as for every way out). `init` calls `tracker.load` once in the background when the stored copy has a tracker and no `details`.
- **`PopupServices`**: `copyText: (text) => navigator.clipboard.writeText(text)`, looked up at the click, and `openDetails: () => openAppPage("settings", { section: "my-details" })`.
- **`copier.copy`**: takes a number, clears `last` and calls `write` at once, inside the click. The outcome is set after the write and one `tick()`, so the region was empty in between and the same words are announced again. Only the highest number may set `last`; a throw, a rejection or a missing `navigator.clipboard` is `ok: false`. The 2,000 ms timer starts with the outcome and restarts with each copy; `destroy` clears it.
- **Live region**: the one `role="status"` in `Popup.svelte` holds the job text and the copy text as two children, with `aria-atomic="false"`, so a copy does not read the last job outcome again. The words in the heading row are `aria-hidden`.
- **Markup**: `<section aria-labelledby>` with an `h2`, then a list of `button.bar-inset`, keyed by the folded name, `aria-label="Copy LinkedIn"`, `title` = the value. The button is the click target; the icon is decorative. **Edit** and **Add** are plain text buttons in the DOM after the heading; the outcome takes the place of Edit (`visibility: hidden`), so the row keeps its height; without Edit it shows in the same place.
- **Look**: copied = the `bar-solid` colours; failed = the border in `--sh-paper`; the border is 1 px in every state. Height 32 px, `max-width: 100%`, the name in a span with `text-overflow: ellipsis`. Rows: `flex-wrap`, gap `--sh-space-2`, `max-height: 112px` (three rows and two gaps), `overflow-y: auto`; the focus outline is drawn inside the button, or the scroll box would cut it.
- Focus never moves on a copy, and the band is after the footer in the DOM, so it is last in the tab order.

## 10. Error handling

| What happens | Result |
| --- | --- |
| The name is not in the sheet any more | `RowNotFound`: nothing written, reload, `gone(name)` in the section |
| The name was added in the sheet meanwhile | `Duplicate`: nothing written, message under the row |
| Offline, rate limited, sign-in lapsed | Entry stays in the queue; the section says so; the list and the popup show the change |
| Google refuses (403) | `Forbidden`, or `ReadOnly` once the file is known to be view-only; the section turns to plain text and the line under the list keeps the reason |
| The tab was deleted between two reads | The cached tab list is refreshed (initial §6); a change creates the tab again |
| The tab appeared between the read and `addSheet` | 400; `retryStale` runs the change once more on a fresh read |
| The formatted read fails | A load shows the raw text; a change fails and is retried by its error code |
| Undo after the worker lost or replaced the row | `failed`, `UNDO_GONE` |
| `writeText` rejects | "Couldn't copy LinkedIn" for 2 seconds |
| The stored copy has a malformed `details` | `readSnapshot` treats anything but `null` or an array of `{ name, value }` strings as absent |

## 11. Test cases

`M1` to `M14` are the must-haves of PRD §13.1.

| File | Cases | For |
| --- | --- | --- |
| `src/tracker/details.test.ts` | Missing, blank, header-only tab; nameless and repeated rows; columns swapped, renamed, shifted by an extra column; value kept with its spaces; a value of spaces has no value; name errors with case, inner spaces and full-width letters; own name with another case allowed; each overlay kind, on `null`, `[]` and `undefined`; the overlay applied twice | M1, M6, M10, M11 |
| `src/backends/ops/details-ops.test.ts` | Each kind: normal, missing, blank and header-only table; first match among repeats; add after an ignored row and after a note in an extra column; no edit for equal text; refusals with their messages; restore past the end and run twice; input not mutated | M6 to M8, M10 to M12 |
| `test/contracts/backend/details.ts` | For both backends: load; `+48 555`, `007`, `=1+1`, `12.50`, `2026-12-25`, `TRUE` come back unchanged after set and add; set, add, remove, restore with extra columns and ignored rows equal before and after; a removed and restored row equals the original; refusals change nothing; load, `ensureSchema` and `ensureFormatting` leave a tracker without the tab as it is; `insertRow` leaves the tab as it is | M6 to M12, M14 |
| `src/backends/google-sheets/backend.details.test.ts` | Exact requests per case of §5; one `batchUpdate` on the first change; tab made by hand after the first load; number, date and boolean cells read as shown, the extra read only then, its failure on load and on a change; add at the grid's edge; delete in a two-row grid; a formula and a note in an extra column survive Undo; a failed row read deletes nothing; 400 on `addSheet` runs again | M6 to M9, M11 |
| `src/backends/google-sheets/requests.test.ts`, `backend.create.test.ts`, `inspect.test.ts` | Fifth tab, names, text format; the follow-up batch fails and the tracker is still created; `missingTabs` without the tab | M5, M6 |
| `src/service/tracker-service.details.test.ts` | `details` in the snapshot, kept after a failed load, gone after disconnect; not served from cache without the field; `pendingDetails` on enqueue, `written`, dropped after a load; `pending` has none of it; Undo before and after the removal ran, after a restarted worker, with a wrong id, after another change, after a switch; a late failure in `sh:failed`; view-only refused | M3, M8, M12, M13 |
| `src/service/contract/page-snapshot.test.ts`, `src/service/worker.test.ts` | No detail text in `sh:page` or in the answer to `page.load`; a content caller is refused by both RPCs | M14 |
| `src/service/validate.test.ts` | Limits, each kind, `restore` refused, unknown field and kind | M10, M14 |
| `src/platform/app-page.test.ts`, `src/ui/shared/app-view.test.ts` | Section on a new and on an open tab; `#settings`, `#board`, unknown section | M4 |
| `src/ui/app/App.section.test.ts` | Focus on the heading; address back to `#settings`; a second visit works; leaves set-up's last step; stays in set-up without a tracker | M4 |
| `src/ui/popup/details-band.svelte.test.ts` | `bandFor` for every row of HLD §7.1; copy done, rejected, thrown, missing clipboard; 2 seconds; a second copy restarts them; a late first answer is ignored; same detail twice is announced twice | M1 to M3 |
| `src/ui/popup/Popup.details.test.ts` | Names, order, `title`; the exact value is copied; words in the `status` region; the popup stays, form and draft unchanged; focus stays on the button and starts on Company; tab order; Edit and Add; `insertRow` carries no detail | M1 to M4, M14 |
| `src/ui/settings/details/details-list.svelte.test.ts` | Every row of the answer table; blur after Enter sends once; rename then value uses the new name; a snapshot while typing; name errors hold the value; row not written yet; removal, Undo, failure; late failures acknowledged | M7, M8, M10, M12, M13 |
| `src/ui/settings/details/details-list.integration.svelte.test.ts` | The list on the real service and the fake Sheets API, snapshots pushed through storage: first change, rename and add while saves run, removal and Undo, offline | M6 to M8, M12, M13 |
| `src/ui/settings/details/DetailsSection.test.ts` | Accessible names, placeholder, predefined names on `null`, empty list on `[]`, focus moves, roles, read-only text without controls, the message after a change to view-only | M6, M8, M10, M13 |
| `src/ui/settings/Settings.test.ts` | The section between Appearance and Statuses | |
| `src/ui/styles/theme.test.ts` | Bar text and muted text on the bar and on the tint, pine on paper: 4.5:1 in both themes | |
| `test/guards/lint-rules.test.ts`, `manifest.test.ts` | Zones between the settings parts; permissions unchanged | M14 |
| `site/site.test.ts`, `test/guards/repo-files.test.ts` | The line of PRD §12 on the homepage and in the README; the two statements on the privacy page | |
| `e2e/details.spec.ts` | Copy with the real clipboard call and typed form text kept; the band inside 600 px with twelve details and the footer in view; Edit focuses the heading just below the header in the page that is open, and Add does so in a new one; a value changed offline is one entry in `sh:queue` and is what the popup copies; a lapsed sign-in shows the details without Edit | M1 to M4, M13 |

## 12. Testing notes

- **Fake Sheets API** (`test/fakes/sheets/`): serves the tab in `tables()` and in its seed, `deleteDimension` for rows, `repeatCell` with the text format, number formats on `spreadsheets.create`, `ROW_CELL_FIELDS`, `formulaValue`, and formulas, notes and shown text per tab. `insertDimension` and `deleteDimension` move all of these with their rows. It keeps refusing anything it does not know, including the deletion of the last row that is not frozen.
- The contract harness normalises cells with `trim`; the round-trip cases compare raw cells instead.
- A snapshot in a test needs `details` (`null` is enough), or the popup asks the worker for a load. `settingsSnap()` and the popup's `snap()` set it.
- Clipboard: component tests pass `copyText`; e2e lets the product call the real `navigator.clipboard.writeText`, then grants `clipboard-read` and reads the clipboard back. Nothing in the product knows about it.
- E2E has no Google (add-page LLD §8): a change is queued, and the load after it stores `AuthExpired`.
- `npm run test:live` checks what the fake assumes: `=1+1` as `stringValue` stays text, and a deleted row comes back with its cells.

## 13. Known gaps

- A row moved by hand between the read and the write of a change can receive it (initial §6 has the same window).
- With two rows of one name, removing or renaming the first makes the second count, so it appears in the list. Undo puts the first one back.
- A value cell that holds a formula shows its result. Editing it in Settings replaces the formula with the text, and Undo does not cover edits.
- Undo restores values, formats, notes and validation of the cells, not the row's height or a smart chip.
- A change whose answer was lost and which is tried again meets its own result: an `add` or a rename ends as "already in the list" or "no longer in your sheet", a `remove` as the latter without Undo. The sheet is right and the reload shows it; `insertRow` behaves the same.
- When a queued rename is refused later, a queued value change made under the new name fails with it as `RowNotFound`, or goes to a row that has got that name in the sheet.
- If the worker dies between deleting the row and storing it, Undo answers `UNDO_GONE`.
