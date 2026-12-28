# My details

Date: 2026-12-28. What to know before changing the code of this feature. Extends the [initial LLD](2026-12-16-initial.md), the [add-page LLD](2026-12-17-add-page.md), the [board LLD](2026-12-18-board.md), the [extension points LLD](2026-12-19-extension-points.md) and the [source layout LLD](2026-12-19-source-layout.md); where they differ, this file wins. Requirements: [PRD](../prds/2026-12-25-my-details.md). Architecture, and what can go wrong with every change: [HLD](../hlds/2026-12-25-my-details.md).

## 1. Rules that must not be broken

All rules of the earlier LLDs hold. In addition:

1. **A read never makes the tab.** `load`, `ensureSchema`, `open`, `inspect` and the formatting pass neither add nor write the `My details` tab. Only `createSheetsTracker` and `changeDetails` do.
2. **A row is found by name on a fresh read.** A change never uses a position from the snapshot. `Detail.row` exists only so Undo can put a row back in its place.
3. **Only the target is written.** A rename writes column A of one row, a value column B of one row, an add one new row. No other cell of the tab is written, read into the snapshot or cleared; ignored rows (no name, repeated name) are never a target. The one exception is `restore`, which writes back the row its own `remove` returned, the cells from column C on exactly as they were (`writeCells`), never as text.
4. **Every name and value written in this tab is text:** a string value plus the number format `TEXT` (`textCell` in `detail-requests.ts`). Never write a detail through `writeRowsRequest` or with `USER_ENTERED` input.
5. **Details stay in trusted contexts.** They are never added to `PageSnapshot`, `sh:page`, `storage.session` or the result of an RPC that a `content` caller may make. `tracker.changeDetails` is page-only.
6. **The clipboard is written in one place,** `copyText` in `src/platform/clipboard.ts`, called only from a click handler. It looks `navigator.clipboard` up when called, has no fallback, and nothing reads the clipboard.
7. **The popup makes no details RPC.** The band comes from the snapshot through `bandOf`; whether **Edit** shows comes from `canWrite` inside it (add-page LLD rule 1). A snapshot without `details` is shown as a list without values; the popup starts no load for it.
8. **No new live region in the popup.** The copy outcome is announced through the visually hidden `role="status"` element at the top of `Popup.svelte`; the words in the band are `aria-hidden`, and the band has no `role="status"` or `aria-live` of its own.
9. **The words of PRD §5.2 and §6 are written once:** `DETAIL_TEXT` in `src/tracker/details.ts` (errors, shared with the worker), `copier.svelte.ts` (copy outcomes) and `detail-text.ts` (section lines and labels).
10. **A change waits only for what it depends on:** an unanswered change of its own row, or of a row that has the name it wants. Everything else goes to the worker at once, because only what the worker has survives a closed page. Never send a change built from a name captured earlier.
11. **Only `sync()` rebuilds the editor's rows from the snapshot,** and only when it is not holding (§7). A removed row comes back by being put back, never by a rebuild: a rebuild would drop the waiting changes of the other rows.

## 2. Files

| File | Holds |
| --- | --- |
| `src/tracker/details.ts` | `DETAILS_TITLE`, `DETAILS_HEADER`, `SEED_DETAIL_NAMES`, `DETAIL_LIMITS`, `DETAIL_TEXT`, `Detail`, `DetailChange`, `RemovedDetail`, `DetailResult`, `seedDetailsTable`, `isBlankDetails`, `parseDetails`, `findDetailRow`, `nameProblem`, `valueProblem`. Pure; imports only `./keys` and the `Cell` type. |
| `src/backends/ops/detail-ops.ts` | `DetailEdit`, `DetailsOutcome`, `changeDetails`, `applyDetailEdits`, `restorePlace`. Pure. |
| `src/backends/types.ts` | `LoadResult.details?`, `TrackerBackend.changeDetails`, the `changeDetails` variant of `WriteOp` and its `runOp` case. |
| `src/backends/ops/table-ops.ts` | `TrackerDocument.details?: Cell[][]`: the tab as read, absent when the spreadsheet has none. No function in this file reads it. |
| `src/backends/memory.ts` | `load` returns `details`; `changeDetails` stores the outcome's table. |
| `src/backends/google-sheets/detail-requests.ts` | `TEXT_FORMAT`, `textCell`, `writeDetailCellsRequest`, `insertDetailRowRequest`, `deleteDetailRowRequest`, `detailsSheet` (the tab of a new tracker). |
| `src/backends/google-sheets/details-tab.ts` | `detailRequests` (pure: outcome to requests) and `changeDetailsOnce` (read, pure op, one `batchUpdate`). |
| `src/backends/google-sheets/sheet-state.ts` | `State.detailsTab?`, `read(…, { details })`, `readDetails()`, the display read for non-text cells, fresh metadata while the tab is unknown. |
| `src/backends/google-sheets/mapping.ts` | `tablesFromBatchGet` returns `TrackerTables & { details?: Cell[][] }`: `details` is set when a range is the `My details` tab. |
| `src/backends/google-sheets/requests.ts` | `createSpreadsheetBody` adds `detailsSheet()` as the fifth tab. |
| `src/backends/google-sheets/backend.ts` | `load` returns `parseDetails(state.doc.details)`; `changeDetails` is one delegate in `retryStale`. The file is near the 450-line cap: nothing else goes here. |
| `src/errors.ts`, `src/ui/shared/error-text.ts` | The codes `DetailNotFound` and `DetailExists`; both pass their message through `describeError`. |
| `src/service/contract/snapshot.ts` | `TrackerSnapshot.details?`. |
| `src/service/tracker-service.ts`, `src/service/stale-snapshot.ts` | `details` into the snapshot; kept through a failed load of the same tracker. |
| `src/service/contract/tracker-rpc.ts`, `src/service/validate.ts`, `src/service/worker.ts` | `tracker.changeDetails`: the table line, the validator, the `WRITE_METHODS` entry. |
| `src/platform/clipboard.ts` | `copyText`. |
| `src/platform/app-page.ts`, `src/ui/shared/app-view.ts` | `SETTINGS_SECTIONS`, `SettingsSection`, the `section` option of `openAppPage`, `sectionOfHash`. |
| `src/ui/app/App.svelte`, `src/ui/settings/Settings.svelte`, `src/ui/kit/Section.svelte` | The section from the hash, handed down, consumed; `Section` scrolls to and focuses its heading when asked. |
| `src/ui/popup/details-band.ts` | `Band`, `bandOf`. Pure. |
| `src/ui/popup/copier.svelte.ts` | `createCopier`, `COPY_SHOWN_MS`, `COPY_TEXT`. |
| `src/ui/popup/DetailsBand.svelte` | The band's markup and styles. |
| `src/ui/popup/controller.svelte.ts`, `Popup.svelte`, `services.ts`, `src/entrypoints/popup/App.svelte` | `band`, `copier`, `openDetails`; the band below every view; `copyText` and `openDetails` services. |
| `src/ui/settings/details/editor.svelte.ts` | `createDetailsEditor`: saving, Remove, Undo, lines. Near the 450-line cap. |
| `src/ui/settings/details/editor-row.svelte.ts` | `Row`, `EditorRow`, `Removal` (the Undo record), `mergeRows`, and the checks across rows (`refused`, `inUse`): one row, and the rows for a loaded list. |
| `src/ui/settings/details/detail-text.ts` | Section lines and accessible names. |
| `src/ui/settings/shared/outcome.ts` | `describeOutcome`, in the feature's `shared/` because the `sections` and `details` parts both use it (source layout LLD §1). |
| `src/ui/settings/details/DetailsSection.svelte`, `DetailRow.svelte` | The section and one editable row. |

## 3. Tracker format (`src/tracker/details.ts`)

```ts
export const DETAILS_TITLE = "My details";
export const DETAILS_HEADER = ["Name", "Value"] as const;
export const SEED_DETAIL_NAMES = ["Full name", "Email", "Phone", "LinkedIn", "GitHub", "Website"] as const;
export const DETAIL_LIMITS = { name: 40, value: 500 } as const;
export const DETAIL_TEXT = {
  noName: "Give this detail a name.",
  nameTooLong: "A name can have up to 40 characters.",
  valueTooLong: "A value can have up to 500 characters.",
  valueLines: "A value is one line.",
  taken: (name: string) => `“${name}” is already in the list.`,
  gone: (name: string) => `“${name}” is no longer in your sheet.`,
};

export interface Detail { name: string; value: string; row: number }
export type DetailChange = /* HLD §5 */;
export interface RemovedDetail { name: string; value: string; row: number; after: string | null; extra?: ExtraCell[]; others?: number }
export interface ExtraCell { value: Cell; source?: Record<string, unknown> } // source: the whole cell as the backend stores it
export interface DetailResult { removed?: RemovedDetail }

export function seedDetailsTable(): string[][]; // header, then [name, ""] per predefined name
export function isBlankDetails(table: Cell[][] | undefined): boolean; // no table, or every cell empty after trimming
export function parseDetails(table: Cell[][] | undefined): Detail[];
export function findDetailRow(table: Cell[][], name: string): number; // 0-based index of the first row >= 1 whose column A folds to the name; -1
export function nameProblem(name: string, others: readonly string[]): string | null;
export function valueProblem(value: string): string | null;
```

- A cell's text is `String(cell ?? "").trim()`. Names compare through `fold`; a name is shown and stored as its trimmed text, inner spaces as typed.
- `parseDetails`: a blank or missing table is parsed as `seedDetailsTable()`. Row 0 is skipped whatever it holds. `row` is the table index plus one. A row with an empty name, or a name already seen through `fold`, is left out. Rows are ragged as Google returns them: a row may be `[]` or hold only its name, and a missing cell reads as empty.
- `nameProblem(name, others)` takes the trimmed name and the names of the other details and returns the message of the first problem: `noName` when empty, `nameTooLong` over 40 characters, `taken(<the other detail's spelling>)` when one of `others` folds to it. `valueProblem` returns `valueLines` when the value holds `\r` or `\n`, `valueTooLong` over 500 characters after trimming.
- The curly quotes in `taken` and `gone` are U+201C and U+201D, as in the PRD.

## 4. Backends

### 4.1 The pure op (`src/backends/ops/detail-ops.ts`)

```ts
export type DetailEdit =
  | { type: "write"; row: number; column: number; values: string[] } // 0-based, header = row 0; text cells from `column` on
  | { type: "writeCells"; row: number; column: number; cells: ExtraCell[] } // the user's own cells of a restored row
  | { type: "insertRow"; row: number } // a blank row at this index; rows from it on move down
  | { type: "deleteRow"; row: number };

export interface DetailsOutcome {
  table: Cell[][]; // the tab after the change
  edits: DetailEdit[]; // what a backend writes, in order; empty = nothing
  seeded: boolean; // the tab was missing or blank: `edits` write the whole table
  result: DetailResult;
}

export function changeDetails(table: Cell[][] | undefined, change: DetailChange): DetailsOutcome;
export function applyDetailEdits(table: Cell[][], edits: readonly DetailEdit[]): Cell[][];
export function restorePlace(table: Cell[][], row: number, after: string | null): number;
```

Order inside `changeDetails`:

1. For a rename, a value change and an add: trim `to`, the new `name` and `value`, and check them with `nameProblem(name, [])` and `valueProblem`; a problem throws `TrackerError("SchemaInvalid", <message>)`. The target `name` of a rename, a value change or a remove is not checked for length: a long name typed in the sheet must stay addressable. A `restore` is not trimmed and not checked against the limits, because it puts back what the sheet held; only an empty name is refused (`DETAIL_TEXT.noName`).
2. `seeded = isBlankDetails(table)`; the working table is `seedDetailsTable()` when seeded, else a copy of `table`.
3. Apply the kind (HLD §6). `DetailNotFound` carries `DETAIL_TEXT.gone(name)` with the name as sent; `DetailExists` carries `DETAIL_TEXT.taken(<the existing row's spelling>)`. A rename's uniqueness check skips the target row itself, so changing only the case of a name is allowed.
4. `add` writes at the index after the last row that holds any non-empty cell in any column, and at 1 at the least.
5. `remove` returns `result.removed`, the row as deleted: `name` (trimmed text of column A), `value` (`String(cell ?? "")` of column B, not trimmed), `row` (its index plus one), `after` (the name of the nearest row above it that `parseDetails` would return, else `null`), `extra` (its cells from column C on as `{ value }`, a number or boolean kept as such, trailing empty ones dropped; the key is absent when there are none; the Sheets backend adds each `source`, §4.3) and `others` (how many of the remaining rows have its name; the key is absent when none).
6. `restore` counts the rows whose name folds to `name`. More than `others ?? 0` throws `DetailExists`. Otherwise it inserts at `restorePlace(table, row, after)` and writes `[name, value]` as text from column A and, when there is an `extra`, one `writeCells` from column C. So `changeDetails(removed.table, { kind: "restore", ...removed.result.removed })` gives back the table as it was before the remove, and a second run of the same restore is refused.
7. When `seeded`, the returned `edits` are replaced by one `write` per row of the final table (column 0, name and value as text), followed by the `writeCells` of a restore, so a backend creates the whole tab from them. A refusal (step 3) is thrown before this, so a refused change never creates the tab.
8. `table` is built with `applyDetailEdits`, so it and `edits` cannot disagree.

`restorePlace` (0-based index to insert at; `row` is the 1-based sheet row the detail had, 0 when unknown):

```ts
const anchor = after === null ? 0 : findDetailRow(table, after);
if (anchor < 0) return /* index after the last row that holds anything, at least 1 */;
const i = row - 1;
const clear = /* no row strictly between anchor and i is a detail that parseDetails would return */;
return anchor < i && clear ? i : anchor + 1;
```

The old row can lie past the last row that holds anything (blank rows above the removed detail); it is still its place.

### 4.2 Interface and memory backend

```ts
// src/backends/types.ts
interface LoadResult { /* … */ details?: Detail[] } // absent: the backend has no details; the service then uses parseDetails(undefined)
interface TrackerBackend { /* … */ changeDetails(change: DetailChange): Promise<DetailResult> }
type WriteOp = /* … */ | { type: "changeDetails"; change: DetailChange };
```

`MemoryBackend`: `load` adds `details: parseDetails(this.doc.details)`; `changeDetails` runs the pure op on `this.doc.details`, stores `outcome.table` as `doc.details` and returns `outcome.result`. A refusal stores nothing. `failNext` applies as to every method.

### 4.3 Google Sheets

**Requests** (`detail-requests.ts`):

- `textCell(value)`: `{ userEnteredValue: { stringValue: value }, userEnteredFormat: { numberFormat: { type: "TEXT" } } }`; for `""` the `userEnteredValue` key is left out, which clears the value and keeps the format.
- `writeDetailCellsRequest(sheetId, row, column, values)`: one `updateCells` with `fields: "userEnteredValue,userEnteredFormat.numberFormat"`.
- `writeOwnCellsRequest(sheetId, row, column, cells)`: one `updateCells` of the user's own cells with `fields: OWN_CELL_FIELDS` (`userEnteredValue,userEnteredFormat,textFormatRuns,dataValidation,note`: everything of a cell that can be read and written back). It writes `source`, or `textCell` of the value for a cell without one.
- `insertDetailRowRequest(sheetId, row)`: `insertDimension`, `ROWS`, `[row, row + 1)`, `inheritFromBefore: row > 1` (a row below the header must not take the header's style).
- `deleteDetailRowRequest(sheetId, row)`: `deleteDimension`, `ROWS`, `[row, row + 1)`.
- `detailsSheet()`: `{ properties: { title: "My details", gridProperties: { frozenRowCount: 1 } }, data: [{ startRow: 0, startColumn: 0, rowData }] }`; row 1 holds `Name` and `Value` as string values with `headerFormat()` plus the `TEXT` number format, each following row a `textCell(name)` and a `textCell("")`.

**Read** (`sheet-state.ts`):

- The tab is `findSheet(sheets, DETAILS_TITLE)`, unless it is the main tab (then details read as missing; HLD §13.6, limitation 9).
- `read(freshMeta, { details: true })` (used by `load`) adds the tab's range to the `values:batchGet` when the tab exists and sets `State.detailsTab` and `doc.details`.
- `readDetails(): Promise<{ tab?: SheetProperties; table?: Cell[][]; sheetIds: Set<number> }>` (used by a change) reads the metadata fresh, every time, and, when the tab exists, one `values.get` of the tab with `UNFORMATTED_VALUE`. It does not read the other tabs. The tab is read by title and written by sheet id, so a cached id could belong to a tab renamed since, and the change would land in that one.
- `readRowCells(tab, row)` (used by a remove): one `spreadsheets.get` of the row with `OWN_CELL_FIELDS`. The range is the whole row (`6:6`), which is valid for a tab of any width.
- `read` and `readDetails` resolve non-text cells the same way: when any cell of the table is a number or a boolean, one `values.get` of the tab with `FORMATTED_VALUE` replaces those cells with the shown text; when that request fails, the cells become `String(raw)` and a warning is logged.
- With `details` asked for and the cached metadata listing no `My details` tab, the metadata is read fresh. With the tab cached and then deleted in the sheet, the values read fails and the existing "refresh once" path of `read` applies.

**Write** (`details-tab.ts`):

```ts
export function detailRequests(
  state: { tab?: SheetProperties; sheetIds: Set<number> },
  outcome: DetailsOutcome,
): { requests: object[]; structural: boolean };
export function changeDetailsOnce(session: SheetSession, change: DetailChange): Promise<DetailResult>;
```

- `changeDetailsOnce`: `readDetails()` → `changeDetails(table, change)` → `detailRequests` → `session.batchUpdate(requests, structural)` → `outcome.result`. No edits: no request. A remove from a tab that was not seeded calls `readRowCells` before the `batchUpdate` and answers with those cells from column C on as `extra`, trailing `{}` dropped; a cell that only has a format or a note counts. A failure of that read fails the change before anything is deleted.
- `detailRequests`: when `state.tab` is undefined, the first requests are `addSheet` with `sheetId = max(sheetIds) + 1` and the title, then `headerStyleRequests(sheetId, 2)`. When the tab exists and the outcome is `seeded`, `headerStyleRequests` comes first as well, after the appends a small grid needs: cells outside the grid cannot be styled. Each edit becomes its request, in order.
- **Grid size.** With the tab's `gridProperties` known, `detailRequests` tracks the row count through the inserts and deletes and puts an `appendDimension` (`ROWS` or `COLUMNS`) in front of a write or an insert that would fall outside the grid, and a row append in front of a delete that would leave only frozen rows, which Google refuses. A tab added in the same batch has Google's default grid, 1000 by 26. The metadata mask asks for `frozenRowCount` for this.
- `structural` is true when the batch adds a sheet or changes the grid (append, insert, delete), so the metadata cache is dropped.
- `SheetsBackend.changeDetails` wraps the call in `retryStale`: a `batchUpdate` refused with 400 (another browser added or deleted the tab at the same moment) runs once more on a fresh read, when the session had read the metadata before.

**Create and open.** `createSpreadsheetBody` appends `detailsSheet()` after `Settings`. `ensureSchema` and `inspect` are unchanged: `TrackerPreview.missingTabs` never names `My details`.

**Quota.** A load is unchanged in request count when the tab exists and holds text (the range rides in the `batchGet`), one more with non-text cells, and one more (fresh metadata) while the tab does not exist. A change is two reads (metadata and the tab; one more with non-text cells, and one more for the row of a remove) and one `batchUpdate`, then the reload every write gets.

**Fake Sheets API** (`test/fakes/sheets/`): keeps the whole cell (formula, format, note, rich text, own validation rule; it does not compute formulas), read by row and written by `updateCells`; supports `deleteDimension` (rows), the `My details` tab as a seed option and in `spreadsheets.create`, a reader for any tab's stored values and number formats by title, `FORMATTED_VALUE` reads of any tab with a per-cell shown text, and adding a tab as a user would. It still throws on any request it does not know.

## 5. Service (`src/service`)

- `tracker-service.ts` `loadNow`: `details: loaded.details ?? parseDetails(undefined)` in the built snapshot. `stale-snapshot.ts`: `details` is carried over under the same `keep` test as `rows`, and is absent otherwise. `emptySnapshot` has none.
- `contract/tracker-rpc.ts`: `"tracker.changeDetails": rpc<{ change: DetailChange }, WriteOutcome>(PAGE_ONLY)`. `worker.ts`: `"tracker.changeDetails": forward("changeDetails")` in `WRITE_METHODS`.
- `validate.ts`, `tracker.changeDetails`: `change` is an object whose `kind` is one of the five. Every string has at most 50000 characters (Google's limit for a cell); `name` and `to` have at least 1. `after` is `null` or a string, `row` an integer from 0 to 100000, `extra` (optional) an array of at most 18278 cells (Google's column limit), each with a `value` (a string, number, boolean or `null`) and an optional `source` object of at most 1000000 characters as JSON, `others` (optional) an integer from 0 to 1000. Only the keys of the kind are copied to the sanitized result. These caps keep garbage out; the PRD's limits are enforced by the pure op, which answers with a message the section can show.
- `published.ts` is unchanged: `toPendingWrite` returns `null` for the op, so it is counted but not listed (HLD §7).
- `drain.ts` is unchanged: `done` carries the backend's `DetailResult` as `result`.
- `contract/page-snapshot.ts` is unchanged, and its test pins that the output has no `details` key.

## 6. Popup (`src/ui/popup`, `src/platform/clipboard.ts`)

```ts
// src/platform/clipboard.ts
export async function copyText(text: string): Promise<void>; // await navigator.clipboard.writeText(text); a missing API rejects too

// details-band.ts
export type Band =
  | { kind: "hidden" }
  | { kind: "hint" }
  | { kind: "copy"; details: Detail[]; edit: boolean };
export function bandOf(snapshot: TrackerSnapshot | null): Band; // HLD §8

// copier.svelte.ts
export const COPY_SHOWN_MS = 2000;
export const COPY_TEXT = { done: (name: string) => `${name} copied`, failed: (name: string) => `Couldn't copy ${name}` };
export interface CopyOutcome { name: string; ok: boolean }
export function createCopier(write: (text: string) => Promise<void>): {
  readonly outcome: CopyOutcome | null;
  readonly text: string; // COPY_TEXT of the outcome, "" at rest
  copy(detail: { name: string; value: string }): Promise<void>;
  stop(): void; // clears the timer
};
```

- `PopupServices` gains `copyText(text): Promise<void>` and `openDetails(): Promise<void>`; `src/entrypoints/popup/App.svelte` wires them to `copyText` and `openAppPage("settings", { section: "my-details" })`.
- The copier numbers its calls: an answer whose number is not the latest is ignored. Each settled latest call sets the outcome and restarts one `setTimeout(COPY_SHOWN_MS)`; `stop()` runs in the controller's `destroy`.
- `createPopup` exposes `band` (`{ kind: "hidden" }` until `ready`, then `bandOf(snapshot)`), `copier` and `openDetails()` (opens, then closes the popup like `openBoard`).
- `Popup.svelte` renders `DetailsBand` after the view block whenever `band.kind !== "hidden"`. Its visually hidden `role="status"` element reads `ctl.copier.text` while that is not empty. After an outcome it stays empty until the form's own message changes, and then reads the form's message as today: falling back to the older message at once would have it read again. A copy that gives the same words as the outcome still showing empties the region for one tick first, so it is read again.
- `DetailsBand.svelte`, props `{ band, outcome, oncopy, onedit }`:
  - Root `section.pp-details` with `aria-labelledby` its heading; `flex: none` in the popup's column.
  - Heading row: `h2` "My details"; on the right one of: the outcome words in a `span aria-hidden="true"`, or the **Edit** text button (`copy` with `edit`), or nothing. While an outcome shows, Edit is not rendered.
  - `copy`: a `ul` of buttons, one per detail, in order, laid out as a wrapping row (`display: flex`, `flex-wrap: wrap`). Each button: `aria-label="Copy <name>"`, `title` = the value, the name in a `span` that ellipsizes, and an `aria-hidden` icon (copy, or a check while its outcome is `ok`). `data-state` is `copied`, `failed` or absent. The button is never disabled or re-created by an outcome, so focus stays on it.
  - `hint`: "My details" with "Save what you paste often." under it, and the **Add** button on the right; both Edit and Add call `onedit`.
  - Styles from tokens only: ground `--sh-bar`; text `--sh-bar-text`; Edit and the hint line `--sh-bar-muted`; button ground `color-mix(in srgb, var(--sh-bar-text) 8%, transparent)` with a `--sh-bar-line` border (the `.bar-inset` look); `copied` is ground `--sh-bar-text` with text `--sh-bar`; `failed` keeps its colours with a `--sh-bar-text` border. The heading is 13px semibold and a button's name 14px semibold, both from the type tokens. Height `--sh-control-sm` (a new token, 32px), radius `--sh-radius`, gaps `--sh-space-2`, padding `--sh-space-3` on top and `--sh-space-4` at the sides and bottom. The list's `max-height` is three rows and two gaps, with `overflow-y: auto`. No `prefers-color-scheme` or `data-theme` rule.

## 7. Settings section (`src/ui/settings/details`)

```ts
// editor.svelte.ts
export interface EditorRow {
  readonly id: number; // key of the #each; never the name
  readonly saved: { name: string; value: string } | null; // null: a new row not written yet
  readonly name: string; // field text
  readonly value: string;
  readonly error: string; // under the row; "" = none
}
export function createDetailsEditor(deps: {
  change(change: DetailChange): Promise<WriteOutcome>;
  cancel(id: string): Promise<"cancelled" | "notFound">;
  snapshot(): TrackerSnapshot;
}): {
  readonly rows: EditorRow[];
  readonly status: string; // the role="status" line
  readonly alert: string; // the role="alert" line
  readonly undoable: boolean;
  sync(): void; // the snapshot changed
  setName(id: number, text: string): void;
  setValue(id: number, text: string): void;
  commit(id: number, field: "name" | "value"): Promise<void>; // the field was left, or Enter
  leaveRow(id: number): void; // focus left the row
  add(): number; // the new row's id
  remove(id: number): Promise<void>;
  undo(): Promise<void>;
};

// detail-text.ts
export const saved = (name: string) => `${name} saved.`;
export const removed = (name: string) => `${name} removed.`;
export const restored = (name: string) => `${name} restored.`;
export const valueLabel = (savedName: string | null) => (savedName === null ? "Value" : `${savedName} value`);
export const removeLabel = (name: string) => (name === "" ? "Remove new detail" : `Remove ${name}`);
```

**Rows and snapshots (`sync`).**

- The editor remembers the key `[loadedAt, source.id]` of the snapshot its rows came from, whether a change is unanswered, and whether a change was answered `queued` since the last rebuild.
- `sync()` is the only place that rebuilds the rows, from `snapshot.details ?? parseDetails(undefined)`. In order: another `source.id` starts with fresh rows at once and drops the Undo offer, both flags, typed text and the changes whose turn has not come (nothing crosses over to another tracker); an unanswered change means no rebuild; a `stale` snapshot (the load failed) means no rebuild, because it repeats the last good load, which can be older than a change answered since; an unchanged key means no rebuild; a `queued` answer since the last rebuild together with `pendingWrites` above 0 means no rebuild, and that load is used up: it may show the state before the change, so the rows wait for a newer one; otherwise the rows are rebuilt and the `queued` flag is cleared. A load that was already in the snapshot when a `queued` answer arrives is used up as well.
- So the rows follow loads, never the end of a wait. After `done` they keep what was saved until a load with a new `loadedAt` arrives, also when the reload after the write failed or the answer reached the page before the snapshot. After `queued` they keep it until the queue is empty and a load has succeeded.
- The editor calls `sync()` itself after every answer, for a snapshot that arrived while the change was unanswered.
- Rebuild: one row per detail, in order. A detail takes over the existing row whose saved name folds to the detail's name, else one that had or was sent that name before (a load older than a rename, or a lost answer); else it gets a new id. A field keeps its typed text when that differs from the row's previous saved text; otherwise it shows the new saved text. New rows not written yet stay at the end. Rows the snapshot no longer has are dropped.

**Saving (`commit`).**

- The field's text and the saved text are both trimmed and compared; equal means nothing happens. A value is compared as the field shows it, so a saved value with a line break (typed in the sheet) is not sent back because the input dropped the break.
- Name: `nameProblem(text, others)`, where `others` holds, for every other row, its saved name and the text of its Name field when that is not empty. A problem sets the row's `error` and sends nothing. Otherwise `rename` for a saved row, `add` for a new one (with the value typed so far).
- Value: `valueProblem`. For a new row without a name nothing is sent; the value waits for the name.
- Every row has its own promise chain (`Row.last`), and every change of the row goes on it, its removal and the Undo of that too. The first change of an idle row is sent at once, whatever other rows wait for. A rename or an add also waits for the row `inUse` finds: one with an unfinished change that has the wanted name as its saved or typed name. The name is checked again after that wait. When its turn comes a change is built from the row's saved name at that moment; if the row is gone by then, it is dropped. The field is compared with the saved text again at that turn: Enter followed by leaving the field commits twice, and the second finds nothing to save and sends nothing. A new row that was written meanwhile counts as a saved row.
- Outcomes: HLD §9.2. On `done` and on `queued` the row's saved text becomes the new text; on `queued` the editor starts holding. On `failed` the saved text and the field text stay as they are.
- `leaveRow`: a new row with neither name nor value is removed; a new row with a value and no name gets `DETAIL_TEXT.noName`.
- The row's `error` belongs to the field that caused it. It is cleared when that field is edited or committed again, not by the other field: saving a value leaves a refused name's error in place.
- Starting a change clears `status`, `alert` and the Undo offer. A message or an offer that came up after the change was asked for (it was waiting for its turn) stays: the user has not seen it yet.
- A commit sends the text the field had when it was left. Of several waiting commits of one field only the last is sent, and a commit equal to an unfinished one joins it.

**Remove and Undo.**

- `remove(id)`: a new row not written yet is just dropped. Otherwise the row leaves `rows` at once and the editor keeps an undo record: the row itself, its index in `rows`, and a `RemovedDetail` built from the page's copy (`name` and `value` as saved, `row` the detail's `row` in the snapshot or 0 when the snapshot does not list it, `after` the saved name of the row before it or `null`).
  - `done`: `status = removed(name)`; the record's `RemovedDetail` is replaced by `result.removed`, and the removal counts as confirmed.
  - `queued`: the shared "Not saved yet…" text; the record keeps the outcome's `id`.
  - `failed`: the row is put back at its index, the record is dropped and the outcome is handled as HLD §9.2. After `DetailNotFound` the reload that follows the drain takes the row out again.
  - The RPC rejects: the removal may still be in the queue. The row stays out, the record is kept as a waiting removal without an `id`, and the reason goes to `alert`.
- `undo()` waits for the removal's answer, then:
  - Confirmed removal: sends `restore` with the record. `done`: the row is put back at its index with the record's name and value as its saved text, `status = restored(name)`. `queued`: the row is put back, the queued text. `failed`: the message in `alert` (alone for `DetailExists` and `DetailNotFound`), the Undo offer kept, the row stays out.
  - Waiting removal: calls `cancel(id)` when it has an `id`, ignores its answer and its failure, then sends `restore` with the record. `done`, and `failed` with `DetailExists`: the row is put back, `status = restored(name)`. `queued`: the row is put back, the queued text. Another `failed`: as for a confirmed removal.
  - The restore's RPC rejects: the row stays out, the reason goes to `alert` and the offer is kept.
- A change of another row can start while the restore is unanswered and end the offer; a restore that fails makes it again, unless a newer removal has it.
- Putting a row back never rebuilds the other rows (rule 11).
- The `after` of the page's copy is read again when the removal is answered: the row above may have got a new name meanwhile.
- The offer ends when another change starts, when the snapshot's tracker changes, and with the page.

**Components.**

- `DetailsSection.svelte`, props `{ snapshot, focus, onfocused }`. `Section` with `title="My details"`, the first description paragraph through `description`, the second paragraph as a `p` with the same look at the top of the body.
- Editable (`canWrite(snapshot)`): the column headings "Name" and "Value" (plain text, `aria-hidden`), one `DetailRow` per row and the outlined **Add a detail** button.
- The lines come after the list, outside the editable block: `p role="status"` with **Undo** beside it (outside the live region) while `undoable` and the tracker is writable, and `p role="alert"`. Both are always rendered (initial LLD §9), also when the tracker is read-only, so the refusal that turned it view-only stays on screen.
- `DetailRow.svelte`: a Name input (`aria-label="Name"`, `maxlength` 40, 160px), a Value input (`aria-label={valueLabel(saved?.name ?? null)}`, `maxlength` 500, placeholder "Not set", the free width), a remove button with a bin icon (`aria-label={removeLabel(saved?.name ?? name)}`), and under them `p role="alert"` with the row's error, always rendered, named by the Name input's `aria-describedby`; the input gets `aria-invalid` while it has an error. `onblur` and Enter call `commit`; `focusout` whose `relatedTarget` is outside the row calls `leaveRow`.
- Focus: **Add a detail** focuses the new row's Name after `tick()`. Remove focuses **Undo** after `tick()` (when the removed row was not written yet, the Name of the next row, else **Add a detail**). Undo focuses the restored row's Name.
- Read-only: a `dl` of names and values, "Not set" for an empty value, no button and no input.
- Narrow pages: `Section` already stacks its heading and body below 720px; a row keeps Name and Value side by side at every width (the Name field keeps 160px, the Value field shrinks).
- Opened at the section: `DetailsSection` passes `focus` and `onfocused` on to `Section.svelte`, which owns the behaviour. `Section` takes `focus?: boolean` and `onfocused?: () => void`; with `focus` given, its `h2` has `tabindex="-1"`. When `focus` is true (on mount or later) the heading is scrolled into view with `block: "start"`, focused with `preventScroll`, and `onfocused()` is called once. Every section `h2` has `scroll-margin-top: calc(var(--sh-header-h) + var(--sh-space-4))`, so the heading stops just below the sticky header.

## 8. App shell

- `src/platform/app-page.ts`: `SETTINGS_SECTIONS = ["my-details"] as const`, `SettingsSection`, and `openAppPage(view, opts?: { onboarding?: boolean; section?: SettingsSection })`. The hash is `view`, plus `/` and the section when the view is `settings`; both the focus path and the new-tab path use it.
- `src/ui/shared/app-view.ts`: `viewOfHash` compares the hash up to the first `/`; `sectionOfHash(hash): SettingsSection | null` returns the part after it when the view part is `#settings` and the section is in the list.
- `src/ui/app/App.svelte`: `section = sectionOfHash(hash)` goes to `Settings` as `section`, with `onSectionShown`, which runs `history.replaceState(history.state, "", hashOf("settings"))` and re-reads `location.hash`. `Settings.svelte` mounts `DetailsSection` between `AppearanceSection` and `LabelsSection` and passes it `focus={section === "my-details"}` and `onfocused={onSectionShown}`.
- `options.html#settings`, `options.html#board`, `options.html?onboarding=1` and `popup.html` keep their meaning.

## 9. Error handling

| Where | Condition | Result |
| --- | --- | --- |
| Section, before sending | Empty name; a name another row has | The row's error (`DETAIL_TEXT.noName`, `DETAIL_TEXT.taken`); nothing sent; text kept |
| Validator | Wrong shape, unknown kind, a string over its cap | `BadRequest`; nothing queued |
| Service | No tracker; view-only tracker | `failed` with `NotConfigured`; `failed` with `ReadOnly`; nothing queued |
| Pure op | A new name empty or over 40, a value over 500 or with a line break | `SchemaInvalid` with the `DETAIL_TEXT` message; `failed` |
| Pure op | Target row not in the tab | `DetailNotFound`, `DETAIL_TEXT.gone`; `failed`; nothing written |
| Pure op | The name is taken | `DetailExists`, `DETAIL_TEXT.taken`; `failed`; nothing written |
| Sheets client | `Offline`, `RateLimited`, `AuthExpired` | `queued`; retried in order (initial §7) |
| Sheets client | 403 | The access check (add-page §4.2): `ReadOnly` and a read-only snapshot, or `Forbidden` |
| Sheets client | 400 on cached metadata | One more run on a fresh read (`retryStale`), else `Unknown` |
| Sheets session | The display read of non-text cells fails | Raw text is used; a warning is logged; the load succeeds |
| Popup | `copyText` rejects, or `navigator.clipboard` is missing | Outcome `failed`: "Couldn't copy <name>" |
| Section | The RPC itself rejects (no answer from the worker) | The outcome is unknown. `alert` with `describeError(e).message`; saved and typed text stay as they are; a row being removed stays out and Undo is offered; after an Undo the row stays out and the offer stays |

## 10. Test cases

Each behaviour is proven at the lowest level that can prove it (initial LLD §11). File names follow the source layout LLD.

**`src/tracker/details.test.ts`**

- `seedDetailsTable` is the header and the six names in PRD order, each with an empty value.
- `parseDetails`: `undefined`, `[]`, and a table of only empty cells give the six names with `value: ""` and rows 2 to 7; a header-only table gives `[]`; rows come back in table order with `row` = index + 1; a row with an empty name is left out and the rows after it keep their own numbers; `GitHub`, then ` github ` keeps the first only; values are trimmed; a multi-line and a 600-character value are returned whole; a number cell is returned as its text; the header row is skipped even when it does not say `Name`; a row of one cell (`["GitHub"]`) is a detail without a value and an empty row (`[]`) between two details is skipped; a value of spaces only is `""`.
- `nameProblem`: empty and spaces only; 40 passes and 41 fails; `" git  hub "` against `["Git Hub"]` is taken and the message quotes `Git Hub`; a name not in `others` passes.
- `valueProblem`: 500 passes, 501 fails; `\n` and `\r` fail; empty passes.
- `DETAIL_TEXT.taken("GitHub")` and `gone("GitHub")` equal the PRD strings with curly quotes.

**`src/backends/ops/detail-ops.test.ts`**

- Each kind on a present tab: the edits are exactly the one write (or the row insert or delete), and every other cell of the table, including a third column and ignored rows, is identical before and after.
- `rename`: to another spelling of itself (`github` → `GitHub`) is allowed; to another row's name is `DetailExists` quoting that row's spelling; a missing target is `DetailNotFound`; the same text gives no edits; with two rows of the name only the first changes.
- `setValue`: `+48 555 010 199`, `0123`, `=1+1`, `2026-12-25` and `""` are written as given; a missing target is `DetailNotFound`; the same text gives no edits; on a row of one cell (`["GitHub"]`) the write goes to column B of that row.
- `add`: lands after the last row that holds anything, also when that row only has a third-column cell or no name; on a header-only tab at index 1; an existing name is `DetailExists`.
- `remove`: deletes the first row of the name; `result.removed` holds the name, the untrimmed value, the row number, `after` (skipping ignored rows, `null` for the first detail), `extra` (the cells from column C with their type, trailing blanks dropped, absent when there are none) and `others` (absent without a repeated name); a missing target is `DetailNotFound`.
- `restore`: an unchanged table gets the row back at its index, so remove followed by restore gives the original table, also with an ignored row directly above the detail; with a row added above meanwhile it lands directly below `after`; with `after` gone it lands at the end; `after: null` and `row: 0` land at index 1; `extra` is written from column C as its own edit; an existing name is `DetailExists`; with a repeated name, remove followed by restore gives the original table and the same restore run again is `DetailExists`; a 600-character value, a value with a line break and a 60-character name are restored as they were; an empty name is `SchemaInvalid`.
- Missing (`undefined`) and blank tabs: `seeded` is true and the edits write the header and all rows of the predefined table with the change applied, for a rename, a value, an add and a remove of a predefined name; a target outside the predefined names is `DetailNotFound`.
- Limits: a new name of 41 characters, an empty new name, a value of 501 characters and a value with a line break are `SchemaInvalid` with the `DETAIL_TEXT` message; a 60-character target name is accepted.
- Inputs are never mutated.

**`test/contracts/backend/details.ts`** (both backends; the harness seed gains `details?: Cell[][]` and the harness `readDetails()`)

- `load` returns the predefined list for a missing and for a blank tab, `[]` for a header-only tab, and the parsed rows otherwise; none of these loads changes the stored tab or adds one.
- Each change kind: the stored tab afterwards equals the pure op's table; a refusal leaves it unchanged.
- A first change on a tracker without the tab stores the header, the six names and the change; `ensureSchema` and `ensureFormatting` on a tracker without the tab still add none.
- Values `+48 555 010 199`, `0123`, `=1+1`, `1e5`, `2026-12-25`, `TRUE` come back from `load` unchanged.

**`src/backends/google-sheets/detail-requests.test.ts`, `details-tab.test.ts`, `backend.details.test.ts`, `backend.create.test.ts`**

- `textCell`, the three row requests and `detailsSheet()` have the shapes of §4.3.
- `detailRequests`: a missing tab starts with `addSheet` (next free id) and the header style; a blank existing tab gets the header style and no `addSheet`; a write outside a small grid is preceded by `appendDimension`; `structural` is true exactly for add-sheet and grid changes.
- Over the fake API: Remove, then Undo gives numbers, dates, booleans, formulas, formats, notes and validation rules from column C on back exactly, also after a trip through JSON and in a tab made anew; a remove whose read of the row's cells fails deletes nothing; a rename sends one `batchUpdate` with one `updateCells` of one cell, whose stored number format is `TEXT`; a change reads only the metadata and the tab; the first change sends `addSheet` and the cells in one batch; a `batchUpdate` failure leaves no tab behind; a tab added by hand after the metadata was cached is found by the next load and by the next change; a deleted and re-created tab is written at once; a change after the tab was renamed and another took its title goes to the new tab only; a hand-typed date is read as its shown text with exactly one extra request, and a text-only tab causes none; a failed display read falls back to the raw text.
- Create: the body's fifth sheet is `My details` with a frozen styled header and the six names (`requests.test.ts` pins five sheets); open and load of a tracker without the tab send no write that names it.
- `backend.test.ts`: the metadata is cached across loads when the tab exists, and read once per load while it does not.

**`src/service`**

- `tracker-service.details.test.ts`: `details` in the stored snapshot after a load; kept after a failed load of the same tracker and absent after a switch or disconnect; `changeDetails` answers `done` with the result and the reloaded snapshot shows the change; `queued` on `Offline` and applied by the next retry; `failed` with `DetailNotFound` followed by a reload; refused with `ReadOnly` on a view-only tracker without a queue entry; the snapshot survives a JSON round trip.
- `validate.test.ts`: each kind passes with its keys only; an unknown kind, a missing key, a string of 50001 characters, an empty name, a negative row, a non-array `extra`, an `extra` cell without a valid `value` or `source` and 18279 `extra` cells are `BadRequest`; a restore with a 600-character multi-line value passes.
- `contract/tracker-rpc.test.ts`: `tracker.changeDetails` is page-only. `worker.test.ts`: a `content` caller is refused; a page call reaches `service.write` with `{ type: "changeDetails", change }`.
- `contract/page-snapshot.test.ts`: a snapshot with details gives a page snapshot whose JSON holds neither the key nor any detail value.

**`src/platform`, `src/ui/shared`, `src/ui/app`**

- `clipboard.test.ts`: `copyText` calls the `navigator.clipboard.writeText` installed after the module was loaded; a rejection and a missing `navigator.clipboard` reject.
- `app-page.test.ts`: with a section, the focus path and the new-tab path use `#settings/my-details`; without one the URLs are as before.
- `app-view.test.ts`: `viewOfHash("#settings/my-details")` is `settings`; `sectionOfHash` returns the section only for a known one under `#settings`.
- `App.settings.test.ts`: a hash change to `#settings/my-details` focuses the My details heading and leaves `location.hash` at `#settings`; the same from `#board`.

**`src/ui/popup`**

- `details-band.test.ts`: every row of HLD §8, including details in sheet order, valueless details left out, `edit` false for signed-out and read-only, and a connected snapshot without `details` giving the hint (hidden when signed out or read-only).
- `copier.svelte.test.ts` (fake timers): success and failure outcomes and texts; the outcome clears after 2000 ms and not before; a second copy replaces the first and restarts the time; a slow first answer arriving after the second is ignored; the exact value is passed to `write`.
- `controller.svelte.test.ts`: `band` is hidden while loading and follows the snapshot after; no RPC is made for the band, also for a snapshot without `details`; `openDetails` opens and closes.
- `Popup.details.test.ts` (the mount set-up shared with `Popup.test.ts` moves to `test/helpers/popup.ts`): the band is the last element of `main` in the form, added, sign-in and read-only views and absent in set-up; buttons are named "Copy <name>" and carry the value as `title`; a click shows "<name> copied" in the heading row and in the visually hidden `role="status"` element, keeps focus on the button and leaves the Company field's text; after 2000 ms that element is empty, also when the form had a message before the copy, and reads the form's next message; a rejecting `copyText` shows "Couldn't copy <name>"; Edit is absent when read-only or signed out and calls `openDetails` otherwise; the hint row with Add; Company keeps the initial focus with the band shown; the band's styles name no theme selector.
- `src/ui/styles/theme.test.ts`: `--sh-bar-text` and `--sh-bar-muted` on `--sh-bar`, and `--sh-bar` on `--sh-bar-text` (the copied button), meet 4.5:1.

**`src/ui/settings/details`**

- `editor.svelte.test.ts`: rows from the snapshot; an unchanged field sends nothing; a rename sends `rename` and sets `status` to "<new name> saved."; a value sends `setValue`; an empty name and a taken name set the row's error and send nothing while the text stays; a new row sends `add` once it has a name and is dropped when left empty; a value typed before the name rides in the `add`; a value saved right after a rename is addressed to the new name; Enter followed by leaving the field sends one change, for a saved row and for a new one; Remove on a row whose name edit is still being saved removes it under the new name, and Undo restores that name; `queued` shows the shared text, keeps the row's change through a snapshot with the old state, and takes the sheet's state once `pendingWrites` is 0; `DetailExists` on a rename lands under the row; `DetailNotFound` lands in `alert`; other failures keep the typed text; Remove hides the row, `done` offers Undo, and Undo sends `restore` with exactly the `removed` record of the answer, also when its value differs from the page's copy; Undo of a queued Remove calls `cancel` and then sends `restore` from the page's copy, whatever `cancel` answers, and reads `DetailExists` as restored; a failed Remove puts the row back without touching another row's waiting change; a failed Undo keeps the offer; the Undo offer ends at the next change; a snapshot that arrives while a change is unanswered does not replace the rows, and the answer is followed by a sync; after `done` with an unchanged snapshot (the reload failed, or the answer came first) the rows keep the saved change, and the later snapshot replaces them; after `queued` with `pendingWrites` still 0 in the page's snapshot the rows keep the change until a new load with an empty queue; a Remove whose call rejects keeps the row out and offers Undo, which sends `restore` without `cancel`; an unchanged value with spaces around it in the sheet sends nothing; a snapshot with a new `loadedAt` keeps the row id of a renamed detail and keeps typed text in a dirty field; a snapshot without `details` gives the six predefined names; a refused name's error survives a value save in the same row; a name typed and not yet saved in another row counts as taken. `editor.overlap.svelte.test.ts`: with the first change unanswered, changes and a Remove of other rows are sent at once in order; a second change of the same row waits; an add of a name that an unanswered rename gives up waits for it and is then sent; a failed Undo is offered again after another change; a `stale` snapshot does not bring back the load before a saved change.
- `DetailsSection.test.ts`: the heading, both description paragraphs, the predefined names for a snapshot without `details`, the labels of §13.2 of the PRD ("Name", "GitHub value", "Value" for a new row, "Remove GitHub"), the "Not set" placeholder; blur and Enter save; the row error is a `role="alert"` tied to the input; the status and alert lines exist when empty; focus on the new Name after **Add a detail**, on **Undo** after Remove; read-only renders text and no control, and a snapshot that turns read-only keeps the alert line's message; `focus` scrolls and focuses the heading and calls `onfocused`.
- `src/ui/app/App.settings.test.ts`: the section sits between Appearance and Statuses.
- `src/ui/kit/Section.test.ts`: with `focus` true the heading is focused and `onfocused` runs once; without the prop the heading has no `tabindex`.

**Site and guards**

- `site/site.test.ts`: the homepage line of PRD §12; the two privacy statements of PRD §8. A README check lives with the existing README tests if there is one, else in `test/guards/repo-files.test.ts`.
- `test/guards/manifest.test.ts` is unchanged and must stay green.

**E2E** (`e2e/details.spec.ts`, page objects extended; add-page HLD §13 rules)

- The band with a seeded snapshot: buttons in sheet order below the footer, valueless details absent; a click passes the exact stored value to a recorded `navigator.clipboard.writeText`, shows "LinkedIn copied", and text typed in Company is still there; a rejecting stand-in shows "Couldn't copy LinkedIn".
- **Edit** opens Settings with the My details heading focused and just below the header; with a Stillhunt page already open no second one appears.
- A value changed in Settings leaves a `changeDetails` entry in `sh:queue` and the "Not saved yet" line (Google is unreachable in e2e).
- `sh:page`, read in the content script's isolated world, contains no detail value.

## 11. Known gaps

The limitations that can lose or damage data are listed in HLD §13.6 and are not repeated here. In addition:

- The write to a real sheet is covered by the fake Sheets API and, by hand, by the live suite, which gains a details round trip (`test/live/sheets.live.ts`); the e2e suite cannot reach Google.
- A value longer than 500 characters or a name longer than 40 typed in the sheet shows in Settings, but an edit of it is refused until it is shortened. It can be removed, and Undo puts it back as it was.
- A load that was already running when a change was sent can reach the page after the change's answer and before the change's own reload. The rows then show the older state until that reload arrives, a moment later.
- The store description (outside the repo) needs the PRD §12 line at release.

**Manual checks** (real account): a first change on a tracker connected before this feature creates the tab; `+48…`, `0123` and `=1+1` look the same in the sheet, in Settings and when pasted; a date typed by hand into the sheet is copied as shown; rows moved in the sheet reorder the popup after a read; Remove and Undo with a third column filled; copying while signed out; **Edit** from the popup with the board open in another window.
