# My details

Date: 2026-12-25. What to know before changing the code of this feature. Extends the [initial LLD](2026-12-16-initial.md), the [add-page LLD](2026-12-17-add-page.md) and the [board LLD](2026-12-18-board.md); where they differ, this file wins. Requirements: [PRD](../prds/2026-12-25-my-details.md). Architecture: [my-details HLD](../hlds/2026-12-25-my-details.md).

## 1. Rules that must not be broken

All rules of initial §1, add-page §1 and board §1 hold, with one exception: `remove` deletes a row, of the `My details` tab only. In addition:

1. **Every change is safe to run twice** (HLD §4.2). The queue repeats an entry when its answer was lost. A new kind of change needs a "it is already so" case that writes nothing.
2. **Only what changed is written.** `rename` and `setValue` write one cell. Nothing rewrites the tab, except `seeded` on a missing or blank tab.
3. **The tab is created by a change only.** `ensureSchema`, `load`, `open` and `inspect` never add it. `spreadsheets.create` does.
4. **Details stay out of the content script.** `toPageSnapshot` lists its fields one by one; never spread a `TrackerSnapshot` into it.
5. **`details` absent is not the same as no details.** Absent means "never read" (a copy stored before this field); `[]` means the user removed every detail. A missing or blank tab reads as the predefined names.
6. **Names are compared with `fold`** (`src/tracker/keys.ts`), everywhere.

## 2. Format (`src/tracker/details.ts`, pure)

- `DETAILS_TITLE`, `DETAIL_NAMES` (predefined, in order), `DETAIL_LIMITS` (name 40, value 500), `detailsTable()` (header plus predefined names).
- `detailColumns(header)`: the Name and Value columns by heading. A missing heading takes the first free column from the left.
- `detailRows(table)`: the rows that count, each with its row index; `parseDetails(table | undefined)` maps them to `Detail[]` and gives the predefined names for a missing or blank table. Names are trimmed; a value is kept as it is, and one of spaces only is empty.
- `DetailChange` is the vocabulary of HLD §4.1. `id` is the page's own id of a change; `follows` is the id of the change it builds on: for `restore` the removal, otherwise the add or rename that gave the row its name. `applyChanges(list, changes)` is the tolerant in-memory version used by the service and the section: a change that does not fit the list leaves it as it is.
- `nameProblem`, `valueProblem`: the messages of PRD §6; the section and the write plan both use them.

## 3. Backends

- `ops/details-ops.ts`: `planDetailChange(table, change, kept?)` returns `{ seeded, base, step, removed, renamed }`. `base` is the table the step applies to (the predefined one when `seeded`), `step` is `none`, `cell`, `append`, `delete` or `insert`. `applyDetailStep(base, step)` gives the table afterwards. Errors: `SchemaInvalid` (bad text), `Duplicate`, `RowNotFound`; all carry the text the section shows.
- `kept` (`KeptDetail`) is what an earlier try of this change noted before it wrote, or the removal to undo. With `kept.renamed`, a repeated `rename` is done when another row has the new name and the same other cells; otherwise it is refused with `RowNotFound` when the old name has no more rows than `others`. A first `rename` without a row of the old name is always refused; never take a row with the new name as proof. With `kept.removed`, a repeated `remove` compares the number of rows that have the name with `others` (the count right after the removal) and writes nothing when the row is gone already.
- `restore` with `kept.removed`: more rows than `others` means the row is back. Without it, the removal never reached a deletion: a name that is there is left alone, otherwise the page's name and value are inserted. `cellsNow` maps the cells by heading, then by place. The place of a kept row is `skip` rows below the row of `after`; when `after` is gone, `row`, at most the end of the table.
- `google-sheets/details.ts` turns a step into requests. Writes read fresh metadata, because `appendDimension` and `deleteDimension` need the real grid size. A grid that would be left without a data row gets an empty row first: Google refuses to delete the last unfrozen row.
- `remove` reads the row with `spreadsheets.get` (`userEnteredValue`, `userEnteredFormat`, `note`, `dataValidation`, `textFormatRuns`) and awaits `DetailCopy.keep` with it before deleting it. `RemovedDetail.cells` is the backend's own format; nothing else reads it. When that read is refused, the plain cells of the table are used.
- `SheetSession.read` puts the tab in the same `values:batchGet` and calls `readShownDetails` when a name or value is not text (HLD §4.4). That read is strict, unlike `readShown` for the main tab.
- A first sheet titled `My details` in a file without a `Tracker` tab is the main tab; the change is refused with `SchemaInvalid`.

## 4. Service

- `WriteOp` `changeDetails`; RPC `tracker.changeDetails { change }`, page callers only. `validate.ts` accepts existing names of any cell length, new names and values up to `DETAIL_LIMITS`.
- `detail-changes.ts`: `sh:detail-notes` (`detailNotes`), one note per change id: the removed row, what a rename saw of its row (dropped once it is done), or the refusal of an add or rename with the name the row still has (`null` when there is no row: a refused add, or a rename refused with `RowNotFound`; what follows is refused too). `followed` rewrites a change whose rename was refused, just before it runs; `runDetailChange` gives the backend `kept` and `keep`; `dropNote` runs only after the queue entry is gone, because a repeat needs the note; `noteRefusal` runs in `TrackerService.fail`. The notes must stay in `storage.local`: content scripts can read `storage.session`.
- `tracker.unattend { ids }` marks changes nobody waits for, so `fail` records their refusal although an RPC call is still open. A change that builds on a refused add is not recorded: the add was.
- `published.ts`: `pendingDetails(queued, current)` lists the waiting changes; `withQueue` also folds changes written in this drain into `details`, so a failed reload does not show the old list. Each entry is folded once (`TrackerService.folded`): folding a chain of changes twice is not harmless when a name is used again. `staleSnapshot` keeps `details`.
- A failed change nobody waits for goes to `sh:failed` with `type: "detail"` and the name in `company`. A `remove` that finds no row is not recorded: its goal is reached. The board toasts these records like others; the section takes only `type: "detail"`.

## 5. Popup

- `details.svelte.ts` (`createDetailsBand`) derives the band from the popup's view and snapshot and owns the outcome with its 2-second timer. A click takes a sequence number; an answer that is not the latest is ignored.
- The live region in `Popup.svelte` has two parts and `aria-atomic="false"`, so the end of a copy outcome does not read the form's last message again.
- `init` asks the worker for `tracker.load` once when a connected snapshot has no `details`.

## 6. Settings section

- `src/ui/settings/details/`: `DetailsSection.svelte` (frame, messages, read-only list), `DetailRow.svelte` (two fields, bin, error), `list.svelte.ts` (`createDetailsList`: commits, removal, Undo, messages), `rows.svelte.ts` (a row, and `mergeRows`, which lands a snapshot on the rows), `line.svelte.ts` (the messages under the list; `turn` keeps the answer to an earlier change from replacing the status of the last), `queue.ts` (`createSendQueue`: one change at a time, `flush`, `attend`), `kept.ts` (`keptList`: the one list per page and tracker, HLD §4.13; `pagehide` is handled there, not in the component).
- The list is `applyChanges(snapshot.details, snapshot.pendingDetails)`. A row whose field is `touched` keeps its typed text through any snapshot; it is dropped only when its change says the row is gone.
- Changes run one at a time and are built when they start, from the row's name at that moment. `flush()` on `pagehide` sends what is left without waiting, also the running job when it still waits for its `prepare` (`preparing`); `pump` then does not send it again.
- A push may come before the answer to its change. A row in flight therefore claims the name it was sent with before its old one, which a lower, ignored row may have; of two rows with one name the older object wins. A removal that a newer snapshot already contains is not applied to it again.
- `link` gives a change its `id` and `follows`, from the waiting changes in the snapshot and those of this page. Do not cache `follows` on the row: after a reload the row does not know who renamed it.
- While a row has focus the order of the rows stands; `leave(row, true)` applies the sheet's order once focus is outside the list. Reordering earlier would move the focused input.
- A blur with `document.activeElement` still on the field is the window losing focus, not the field; it saves nothing.
- Section is keyed by the tracker's id, so typed text never moves to another tracker.

## 7. Link to the section

`openAppPage("settings", { section: "my-details" })` sets `#settings/my-details`. `viewOfHash` still answers `settings` for it; `sectionOfHash` names the section. `App.svelte` passes it to `Settings.svelte`, which scrolls and focuses once the section is on the page and calls back; `App` then replaces the address with `#settings`.

## 8. Tests

- Contract groups: `test/contracts/backend/details.ts`, run against both backends.
- The fake Sheets API models `deleteDimension`, row insertion at any place, the exact-cell read and the text format. It refuses to delete the last unfrozen row, as Google does.
- `e2e/google.ts` answers the extension's requests to Google with that fake (`context.route` also sees the worker's requests) and replaces `getAuthToken` in the running worker; `e2e/details.spec.ts` uses it.
