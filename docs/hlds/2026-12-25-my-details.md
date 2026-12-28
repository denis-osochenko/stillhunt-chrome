# My details

Date: 2026-12-25. How the [My details PRD](../prds/2026-12-25-my-details.md) is built. Extends the [initial HLD](2026-12-16-initial.md), the [add-page HLD](2026-12-17-add-page.md) and the [board HLD](2026-12-18-board.md); where they differ, this file wins. Sections cited as "PRD §n" are in the My details PRD. Code comments cite this file as "my-details HLD §n".

## 1. Overview

The details are name and value pairs in a fifth tab of the tracker's spreadsheet, `My details`. The worker reads the tab with every load and publishes the pairs in the tracker snapshot, the copy that the extension pages read. The popup shows a band with one copy button per detail that has a value; a click writes the value to the clipboard from the popup page itself. The Settings page has a section that edits the list; every edit is one write through the worker's write queue, like any other change to the sheet.

| Part | Where | What it does |
| --- | --- | --- |
| Format | `src/tracker/details.ts` | The tab's title and header, the predefined names, the reading rules of PRD §4, the name rules and messages. Pure. |
| Change | `src/backends/ops/details-ops.ts` | Turns the stored tab and one change into the tab after it and the steps that write the difference. Pure; shared by every backend. |
| Sheets | `src/backends/google-sheets/details-tab.ts`, `sheet-state.ts`, `requests.ts` | Reads the tab with the other tabs; turns the steps into one `batchUpdate`. |
| Service | `src/service/*` | One write kind and one RPC, `tracker.changeDetail`; the pairs travel in `TrackerSnapshot.details`. |
| Popup | `src/ui/popup/details-band.svelte.ts`, `DetailsBand.svelte` | The band and the outcome of a copy. |
| Settings | `src/ui/settings/details/` | The section and its editor. |
| Platform | `src/platform/clipboard.ts`, `app-page.ts` | The clipboard write; opening Settings at a section. |

### 1.1 Key decisions

| # | Decision | Why |
| --- | --- | --- |
| D1 | The pairs are not part of the tracker schema. They travel beside it: `LoadResult.details`, `TrackerSnapshot.details`. | A broken or missing tab must never make the tracker unreadable, and nothing about jobs depends on it. |
| D2 | `details` is optional in the stored snapshot. A copy without it reads as the predefined names without values. | A copy stored before the feature, and a backend that has no such tab, need no migration. |
| D3 | The content script's copy (`toPageSnapshot`, `storage.session`) is built field by field and has no details. | PRD §8: details are never within reach of a job site's page. |
| D4 | One write kind, `changeDetail`, with five changes: `rename`, `value`, `add`, `remove`, `restore`. | One queue entry type, one RPC and one validator; each change is one user action. |
| D5 | A change names its row by the detail's name, never by a row number. `restore` alone carries a row number, the place the removed row had. | The sheet may be edited by hand between two changes (PRD §6): the row is found again on a fresh read. |
| D6 | Loading never writes the tab. A missing or completely blank tab is seeded by the first change, in the same request as that change. | PRD §4: opening or reading writes nothing. |
| D7 | A value cell is written as a string and formatted as plain text. | PRD §3 and §4: a leading `+` or `0`, a leading `=`, a number or a date comes back as typed, also after a hand edit of the cell. |
| D8 | Removing a detail deletes its sheet row; Undo inserts a row at the same place and writes the removed cells back, extra columns included, as they were entered: a formula stays a formula and a date keeps its format. | PRD §9. This is the one place the extension deletes a row; job rows are never deleted (initial LLD rule 6). |
| D9 | The clipboard is written by the popup page, on the click, with `navigator.clipboard.writeText` looked up at that moment. A refusal is the answer; no second method is tried after it. | A page may write to the clipboard on a user gesture without a permission. The worker has no clipboard, and a fallback after a refusal could report "copied" for a copy the browser refused. |
| D10 | "Open Settings at My details" keeps the address `options.html#settings`. The section travels in a one-shot `storage.local` key that the Settings view takes. | PRD §13.2 fixes the addresses. A storage key also reaches a page that is already open on `#settings`, where the address would not change. |
| D11 | The manifest is unchanged: no new permission, no new host. | PRD §5.2. |

## 2. The data

### 2.1 The tab

The tab is found by its title, `My details`, compared like every tab title (case and surrounding spaces ignored). Row 1 is the header, `Name` and `Value`; it is never read as a detail, whatever it holds. From row 2 down, column A is the name and column B the value. Further columns belong to the user and are never read or written, except that a removed row is put back whole.

Reading (`parseDetailRows`):

- Rows are read in sheet order.
- A row without a name is skipped.
- A name that repeats an earlier one, ignoring case and extra spaces, is skipped: the first row wins.
- Names and values are text with the ends trimmed. What Settings writes is one line: line breaks in typed text become spaces.

A tab that is missing, or has no cell with content at all, reads as the predefined names without values: `Full name`, `Email`, `Phone`, `LinkedIn`, `GitHub`, `Website` (`resolveDetails`). A tab with only its header row reads as an empty list.

### 2.2 In the code

- `Detail` is `{ name, value }`. `DetailRow` adds the 0-based sheet row.
- `TrackerTables.details` holds the raw cells of the tab; it is absent when the spreadsheet has no such tab.
- `LoadResult.details` and `TrackerSnapshot.details` hold the resolved list, in sheet order, empty values included.
- A snapshot kept after a failed load (`stale-snapshot.ts`) keeps the details of the last good copy of the same tracker, so the popup can still copy after a lapsed sign-in.

## 3. Reading and writing in Google Sheets

**Reading.** The tab's range joins the one `values:batchGet` of a load (`UNFORMATTED_VALUE`). A value typed by hand into a cell that is not plain text can come back as a number or a boolean; only then the tab is read once more with `FORMATTED_VALUE`, and those cells take the text the sheet shows. If that read fails, the raw value is kept as text.

**Creating a tracker.** `spreadsheets.create` carries the tab as the fifth sheet: the header with the header style and frozen row of the other tabs, the six names, and each value cell formatted as plain text.

**Changing.** `changeDetail` reads the spreadsheet, runs the pure op on the stored cells and sends one `batchUpdate`, or none when nothing changes. It runs inside the backend's usual retry for a spreadsheet that changed under it.

| Change | Requests |
| --- | --- |
| The first change on a missing tab | `addSheet`, the header style, then one `updateCells` per cell of the seeded tab with the change applied. |
| The first change on a blank tab | The same cells, written in place; no `addSheet`. |
| A name or a value | One `updateCells` for that one cell. |
| A detail added | Two `updateCells`, name and value, on the row after the last row that holds anything. `appendDimension` first when the grid ends there. |
| A detail removed | `deleteDimension` for its row. When the row holds anything beyond column B, one read of that row as entered (`userEnteredValue`, `userEnteredFormat`) comes first and travels with the removed row. |
| Undo | `insertDimension` at the row's old place (`appendDimension` when that is past the grid), then one `updateCells` per cell of the removed row; a row that was read as entered goes back in one `updateCells` with the cells exactly as read. |

Every cell is its own `updateCells`, so nothing beside it is touched. A value cell is written with `userEnteredValue.stringValue` and `userEnteredFormat.numberFormat` of type `TEXT`.

`ensureSchema`, `inspect` and opening an existing spreadsheet do not add the tab and do not report its absence.

## 4. One change

`changeDetails(stored, change)` in `details-ops.ts` is the single place where a change is decided. It returns the tab after the change, the steps that write the difference, and for a removal the removed row.

- The row is found by the name it has now. If no row has it, the op throws `RowNotFound` with "“GitHub” is no longer in your sheet." and nothing is written.
- A new name is trimmed. An empty one throws `SchemaInvalid` with "Give this detail a name."; one that another row has, ignoring case and extra spaces, throws `Duplicate` with "“GitHub” is already in the list.". A row may be renamed to another casing of its own name.
- A name holds up to 40 characters and a value up to 500.
- A change that leaves the cell as it is produces no step.
- On a missing or blank tab the op first seeds the predefined names, then applies the change to them.

The service treats the write like every other: `runOp` dispatches it, the write queue keeps it when the tracker cannot be reached, and the snapshot is read again after the write, whether it was done or refused. The result of a `remove` is the removed row (`RemovedDetail`: its row number and all its cells), which the page hands back in a `restore`.

Two cases need more than the common path, because the snapshot is the only thing the pages read:

- **The read after a write fails.** The stale copy keeps the last good list, and that list is from before the write. `staleSnapshot` therefore applies the detail changes written in that drain to the kept list (`withDetailChange`), so Settings and the popup show what the sheet holds. The next read that succeeds replaces it.
- **A queued change is refused later.** When the queue drains and a detail change fails for good, nobody waits for the answer. It is recorded in `snapshot.failed` like a failed row write (board HLD §8.4), with `type: "changeDetail"`, the detail's name as `key` and an empty `company`. Settings reports and acknowledges these; the board leaves them alone.

`tracker.changeDetail` is a page-only RPC: a content script cannot call it. Its validator bounds every string, the removed row's cells and the size of the row as entered before the change reaches the queue.

## 5. The popup band

### 5.1 What it shows

`bandMode(snapshot)` decides from the snapshot alone:

| Snapshot | Band |
| --- | --- |
| None, or no tracker connected | Hidden |
| Sign-in lapsed (`AuthExpired`), or the tracker cannot be written (`canWrite` is false) | The copy buttons without **Edit**; hidden when no detail has a value |
| Otherwise, some detail has a value | The copy buttons and **Edit** |
| Otherwise | One row with "Save what you paste often." and **Add** |

The band is the last child of the popup's `main`, after every view's footer, so it is last in the tab order and the form keeps the initial focus. It has `flex: none`: when the popup reaches its 600px, the form body gives way first. The button list shows three rows and scrolls inside itself beyond that.

### 5.2 Copying

A click calls `PopupServices.copy` with the stored value. The popup entrypoint wires it to `copyText` (`src/platform/clipboard.ts`), which looks up `navigator.clipboard.writeText` at that call; on a page without it, it selects the text in an off-screen field and calls `document.execCommand("copy")`. The clipboard is never read.

The outcome, "LinkedIn copied" or "Couldn't copy LinkedIn", lives in the band's rune state for 2 seconds. A later click replaces it and restarts the time; when two writes settle out of order, the later click wins. The words appear twice: for the eye in the band's heading row, in place of **Edit**, and for a screen reader in the popup's one live region (`role="status"`), which carries the outcome while it shows. The visible copy is hidden from assistive technology, so the outcome is announced once.

The band reads the same snapshot as the form and nothing else: it does not touch the form, its draft or the worker.

## 6. Settings

### 6.1 The section

`DetailsSection.svelte` sits after Appearance and before Statuses. On a tracker that cannot be written it shows names and values as text, "Not set" for an empty value, and no control. Otherwise it renders the rows of the editor.

`createDetailsEditor` (`editor.svelte.ts`) holds the rules:

- A row keeps the name it has in the sheet (`saved`), the text in its two fields, and the text last written or read. A field is written only when its cleaned text differs from that.
- Writes run one at a time, in the order asked. Each one decides what to send when its turn comes, so it sees what the write before it left.
- A row is committed when a field loses focus or Enter is pressed. The name goes first, then the value. While the name is refused, nothing of the row is written and the typed text stays.
- A new row is written (`add`) as soon as it has a name. Left without a name and a value, it disappears; left with only a value, it asks for a name.
- After a write the row takes the written text at once; the list does not wait for the next snapshot.
- A new snapshot updates every field the user has not changed, adds and drops rows as the sheet has them, and keeps unsaved new rows at the end. A dropped row that held typed, unsaved text is named in the line under the list: "“GitHub” is no longer in your sheet.". While a write runs, or while writes wait in the queue, the list on screen is ahead of the snapshot, so the snapshot waits.
- `RowNotFound` puts its message in the line under the list and shows the current list at once. Only the row whose write was refused takes the sheet's text; text typed in other rows, and new rows not written yet, stay. `Duplicate` and `SchemaInvalid` go under the row. Any other failure, and a queued write, use the sections' common wording (`describeOutcome`).
- A failed change in `snapshot.failed` (a queued change refused later) is said once in the line under the list, with the same words as a direct refusal, and acknowledged with `tracker.ackFailed`. It is said even while other writes still wait.
- Undo is kept until the next write of the section. An Undo that fails or is refused stays on offer, with focus on its button.

Messages under the list are in a `role="status"` line; the **Undo** button sits beside it, not inside it. The line is rendered for a view-only tracker too, so a refusal that turns the tracker view-only is still read out after the fields are gone. Errors under a row are in a `role="alert"` paragraph that the Name field names in `aria-describedby`.

### 6.2 Opening at the section

The popup's **Edit** and **Add** call `openAppPage("settings", { section: "details" })`. It stores `{ section, at, tabId? }` under `sh:goTo` in `storage.local`, then focuses an open extension page or opens a new one. The request is stored before any tab is touched, because the popup may close the moment another tab comes to the front. `tabId` names the open page that is focused, and only the page in that tab takes the request; a request without it is for the tab about to be created. A page in set-up cannot show a section, so it is never reused for one: when no other page is open, a new tab opens.

The Settings view takes the request when it mounts and whenever the key changes while it is on screen. Taking removes the key; a request older than 15 seconds, or one that names no known section, is dropped. The view then scrolls the section's heading to the top, where `scroll-margin-top` leaves room for the sticky bar, and focuses the heading (`tabindex="-1"`).

## 7. Privacy and permissions

- The details are stored in the user's sheet and in `sh:snapshot` (`storage.local`, trusted contexts only). They are not in `sh:page`, the session copy a content script reads, and no message to a content script carries them.
- Adding a job writes the job's row and nothing of the details.
- The clipboard is written on a click in the popup and never read. The manifest's permissions and hosts are as before.
- The section says where the details are kept and who can read them (PRD §6).

## 8. Testing

| Level | What is covered |
| --- | --- |
| Unit | The format and name rules (`details.test.ts`), the op (`details-ops.test.ts`), the Sheets requests (`details-tab.test.ts`, `requests.test.ts`), the validator, the band's rules and timing, the editor, the clipboard helper, the section request. |
| Contract | `test/contracts/backend/details.ts` runs the same cases against the memory backend and the Sheets backend over the in-memory Sheets fake: reading by the rules of §2.1, the first change, every kind of change, values that must stay text, rows addressed by their current name, refusals. |
| Component | The band inside the popup in each popup state, the Settings section, the Settings view's scroll and focus. |
| End to end | `e2e/details.spec.ts`, against the built extension: copying with a stand-in clipboard, **Edit** and **Add** opening Settings at the focused heading in an open or a new page, and one run of the whole way to the sheet with a stand-in for Google in the service worker. |
